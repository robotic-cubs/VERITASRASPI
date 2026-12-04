#!/usr/bin/env python3
"""
Raspberry Pi 5 traffic-light controller + mini web page.

Assumed module wiring (4-pin module):
  Module R   -> BCM GPIO 17
  Module Y   -> BCM GPIO 27
  Module G   -> BCM GPIO 22
  Module GND -> Raspberry Pi GND

Install:
  sudo apt update
  sudo apt install -y python3-gpiozero python3-lgpio
  python3 -m pip install flask --break-system-packages

Run:
  python3 traffic_light_web.py

Open:
  http://<RASPBERRY_PI_IP>:5000
"""

from flask import Flask, jsonify, request, render_template_string
from gpiozero import LED
from threading import Thread, RLock, Event
from time import monotonic, sleep

# Change these if your wires use different BCM GPIO pins.
RED_PIN = 17
YELLOW_PIN = 27
GREEN_PIN = 22

# Set False only if your module is active-low.
ACTIVE_HIGH = True

RED_SECONDS = 15
GREEN_SECONDS = 15
YELLOW_SECONDS = 3
EXTRA_STOP_SECONDS = 15

app = Flask(__name__)

red_led = LED(RED_PIN, active_high=ACTIVE_HIGH)
yellow_led = LED(YELLOW_PIN, active_high=ACTIVE_HIGH)
green_led = LED(GREEN_PIN, active_high=ACTIVE_HIGH)

lock = RLock()
shutdown_event = Event()

state = {
    "mode": "AUTO",
    "signal": "RED",
    "phase": "RED",
    "phase_end": monotonic() + RED_SECONDS,
    "extra_stop_until": 0.0,
    "message": "Automatic cycle running",
}


def set_lights(signal):
    """Only one lamp is illuminated at a time."""
    red_led.off()
    yellow_led.off()
    green_led.off()

    if signal == "RED":
        red_led.on()
    elif signal == "YELLOW":
        yellow_led.on()
    elif signal == "GREEN":
        green_led.on()
    else:
        # Unknown state: fail safe to RED.
        red_led.on()
        signal = "RED"

    state["signal"] = signal


def controller_loop():
    """Runs independently of web requests so timing is not browser-dependent."""
    while not shutdown_event.is_set():
        now = monotonic()
        with lock:
            if state["mode"] == "AUTO":
                # Extra stop temporarily holds RED, then the normal cycle resumes.
                if state["extra_stop_until"] > now:
                    set_lights("RED")
                    state["phase"] = "RED"
                    state["phase_end"] = state["extra_stop_until"]
                else:
                    if state["extra_stop_until"] != 0:
                        state["extra_stop_until"] = 0.0
                        state["phase"] = "GREEN"
                        state["phase_end"] = now + GREEN_SECONDS
                        set_lights("GREEN")
                        state["message"] = "Extra stop finished; automatic cycle resumed"

                    elif now >= state["phase_end"]:
                        if state["phase"] == "RED":
                            state["phase"] = "GREEN"
                            state["phase_end"] = now + GREEN_SECONDS
                            set_lights("GREEN")
                        elif state["phase"] == "GREEN":
                            state["phase"] = "YELLOW"
                            state["phase_end"] = now + YELLOW_SECONDS
                            set_lights("YELLOW")
                        else:
                            state["phase"] = "RED"
                            state["phase_end"] = now + RED_SECONDS
                            set_lights("RED")

        shutdown_event.wait(0.05)


@app.get("/")
def home():
    return render_template_string(PAGE)


@app.get("/api/status")
def api_status():
    with lock:
        now = monotonic()
        if state["mode"] == "AUTO":
            if state["extra_stop_until"] > now:
                remaining = state["extra_stop_until"] - now
            else:
                remaining = max(0, state["phase_end"] - now)
        else:
            remaining = 0

        return jsonify({
            "mode": state["mode"],
            "signal": state["signal"],
            "phase": state["phase"],
            "remaining": int(remaining + 0.999),
            "message": state["message"],
        })


@app.post("/api/mode")
def api_mode():
    data = request.get_json(silent=True) or {}
    mode = str(data.get("mode", "")).upper()
    if mode not in ("AUTO", "MANUAL"):
        return jsonify(error="Mode must be AUTO or MANUAL"), 400

    with lock:
        state["mode"] = mode
        state["extra_stop_until"] = 0.0
        if mode == "AUTO":
            state["phase"] = "RED"
            state["phase_end"] = monotonic() + RED_SECONDS
            set_lights("RED")
            state["message"] = "Automatic cycle started with RED"
        else:
            set_lights("RED")
            state["message"] = "Manual mode enabled; RED selected for safety"

    return jsonify(ok=True)


@app.post("/api/signal")
def api_signal():
    data = request.get_json(silent=True) or {}
    signal = str(data.get("signal", "")).upper()
    if signal not in ("RED", "YELLOW", "GREEN"):
        return jsonify(error="Signal must be RED, YELLOW, or GREEN"), 400

    with lock:
        state["mode"] = "MANUAL"
        state["extra_stop_until"] = 0.0
        state["phase"] = signal
        set_lights(signal)
        state["message"] = f"Manual {signal} signal selected"

    return jsonify(ok=True)


@app.post("/api/extra-stop")
def api_extra_stop():
    with lock:
        now = monotonic()
        if state["mode"] != "AUTO":
            return jsonify(error="Switch to AUTO mode before using Add 15s STOP"), 409

        # If already in the extra-stop hold, add another 15 seconds.
        # Otherwise switch immediately to RED and hold it for 15 seconds.
        if state["extra_stop_until"] > now:
            state["extra_stop_until"] += EXTRA_STOP_SECONDS
        else:
            state["extra_stop_until"] = now + EXTRA_STOP_SECONDS

        state["phase"] = "RED"
        state["phase_end"] = state["extra_stop_until"]
        set_lights("RED")
        state["message"] = f"Additional STOP: {int(state['extra_stop_until'] - now + 0.999)} seconds"

    return jsonify(ok=True)


@app.post("/api/emergency-stop")
def api_emergency_stop():
    with lock:
        state["mode"] = "MANUAL"
        state["extra_stop_until"] = 0.0
        state["phase"] = "RED"
        set_lights("RED")
        state["message"] = "STOP selected (manual mode)"

    return jsonify(ok=True)


PAGE = r"""
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Traffic Light Control</title>
<style>
:root { color-scheme: dark; font-family: Arial, sans-serif; }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; background: #101827; color: #f8fafc;
       display: grid; place-items: center; padding: 22px; }
main { width: min(100%, 520px); background: #1b293b; border: 1px solid #334155;
       border-radius: 22px; padding: 24px; box-shadow: 0 18px 50px #0006; }
h1 { margin: 0 0 6px; font-size: 25px; }
.sub, .small { color: #a8b6c9; }
.sub { margin: 0 0 22px; }
.status { display: flex; align-items: center; justify-content: space-between;
          gap: 12px; padding: 12px 14px; border-radius: 12px;
          background: #111c2c; margin-bottom: 18px; }
.pill { border-radius: 999px; padding: 6px 11px; background: #166534; font-weight: bold; }
.lamps { display: flex; justify-content: center; gap: 18px; margin: 22px 0; }
.lamp { width: 76px; height: 76px; border-radius: 50%; opacity: .18;
        border: 5px solid #475569; box-shadow: inset 0 0 12px #0008; }
.lamp.on { opacity: 1; box-shadow: 0 0 24px currentColor, inset 0 0 10px #fff8; }
.red { background: #ef4444; color: #ef4444; }
.yellow { background: #facc15; color: #facc15; }
.green { background: #22c55e; color: #22c55e; }
.count { text-align: center; margin: 10px 0 22px; }
.count strong { font-size: 42px; }
.section { margin-top: 20px; }
.section h2 { font-size: 14px; letter-spacing: .08em; color: #a8b6c9; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
button { border: 0; border-radius: 12px; padding: 14px 10px; color: white;
         font-size: 15px; font-weight: bold; cursor: pointer; min-height: 50px; }
button:active { transform: scale(.98); }
button:disabled { opacity: .4; cursor: not-allowed; }
.auto { background: #2563eb; } .manual { background: #475569; }
.stop { background: #b91c1c; } .wait { background: #a16207; }
.go { background: #15803d; } .extra { background: #7c3aed; }
.wide { grid-column: 1 / -1; }
#message { min-height: 22px; margin-top: 16px; font-size: 13px; color: #cbd5e1; }
footer { text-align: center; margin-top: 20px; font-size: 12px; color: #8291a6; }
</style>
</head>
<body>
<main>
  <h1>Traffic Light Control</h1>
  <p class="sub">Raspberry Pi 5 Â· Physical traffic signal</p>

  <div class="status">
    <span>Operating mode</span><span id="mode" class="pill">AUTO</span>
  </div>

  <div class="lamps">
    <div id="lamp-red" class="lamp red"></div>
    <div id="lamp-yellow" class="lamp yellow"></div>
    <div id="lamp-green" class="lamp green"></div>
  </div>

  <div class="count">
    <div class="small">CURRENT SIGNAL</div>
    <strong id="signal">RED</strong>
    <div class="small"><span id="remaining">15</span> seconds remaining</div>
  </div>

  <div class="section">
    <h2>OPERATING MODE</h2>
    <div class="grid">
      <button class="auto" onclick="setMode('AUTO')">AUTO MODE</button>
      <button class="manual" onclick="setMode('MANUAL')">MANUAL MODE</button>
    </div>
  </div>

  <div class="section">
    <h2>MANUAL SIGNAL CONTROL</h2>
    <div class="grid">
      <button class="stop" onclick="setSignal('RED')">STOP Â· RED</button>
      <button class="wait" onclick="setSignal('YELLOW')">WAIT Â· YELLOW</button>
      <button class="go wide" onclick="setSignal('GREEN')">GO Â· GREEN</button>
    </div>
  </div>

  <div class="section">
    <h2>AUTOMATIC CYCLE CONTROL</h2>
    <div class="grid">
      <button id="extra" class="extra wide" onclick="extraStop()">ADD 15 SECONDS STOP</button>
      <button class="stop wide" onclick="emergencyStop()">EMERGENCY STOP (RED)</button>
    </div>
  </div>

  <div id="message" role="status">Connecting to Raspberry Pi...</div>
  <footer>Prototype controller Â· Keep disconnected from real road signals</footer>
</main>

<script>
async function post(url, body = {}) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Command failed');
  return data;
}
async function action(fn) {
  try { await fn(); await refresh(); }
  catch (e) { document.getElementById('message').textContent = e.message; }
}
function setMode(mode) { return action(() => post('/api/mode', {mode})); }
function setSignal(signal) { return action(() => post('/api/signal', {signal})); }
function extraStop() { return action(() => post('/api/extra-stop')); }
function emergencyStop() { return action(() => post('/api/emergency-stop')); }

async function refresh() {
  try {
    const r = await fetch('/api/status', {cache: 'no-store'});
    if (!r.ok) throw new Error('Status unavailable');
    const s = await r.json();
    document.getElementById('mode').textContent = s.mode;
    document.getElementById('signal').textContent = s.signal;
    document.getElementById('remaining').textContent = s.remaining;
    document.getElementById('message').textContent = s.message;
    ['RED','YELLOW','GREEN'].forEach(color => {
      document.getElementById('lamp-' + color.toLowerCase())
        .classList.toggle('on', s.signal === color);
    });
    document.getElementById('extra').disabled = s.mode !== 'AUTO';
  } catch (e) {
    document.getElementById('message').textContent = 'Cannot reach controller. Check the Raspberry Pi.';
  }
}
refresh();
setInterval(refresh, 500);
</script>
</body>
</html>
"""


if __name__ == "__main__":
    worker = Thread(target=controller_loop, daemon=True)
    worker.start()
    try:
        # Accessible to other devices on the same Wi-Fi/LAN.
        app.run(host="0.0.0.0", port=5000, debug=False, use_reloader=False)
    finally:
        shutdown_event.set()
        with lock:
            red_led.off()
            yellow_led.off()
            green_led.off()
        red_led.close()
        yellow_led.close()
        green_led.close()