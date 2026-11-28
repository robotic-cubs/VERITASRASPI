"""Terminal controls for the live VERITAS traffic broker."""

import os
import sys

import zmq


BROKER_CONTROL_URL = os.getenv("VERITAS_BROKER_CONTROL_URL", "tcp://127.0.0.1:5557")


def broker_command(command):
    context = zmq.Context.instance()
    socket = context.socket(zmq.REQ)
    socket.setsockopt(zmq.LINGER, 0)
    socket.setsockopt(zmq.SNDTIMEO, 2000)
    socket.setsockopt(zmq.RCVTIMEO, 2000)
    try:
        socket.connect(BROKER_CONTROL_URL)
        socket.send_json(command)
        return socket.recv_json()
    finally:
        socket.close(linger=0)


def get_signal_status():
    result = broker_command({"command": "get_traffic_states"})
    if not result.get("ok"):
        raise RuntimeError(result.get("error", "The broker did not return signal states."))
    return result


def print_status(status):
    print("\nVERITAS traffic signals")
    print("=" * 32)
    print("GPIO outputs: " + ("ENABLED" if status.get("gpio_enabled") else "software state only"))
    checkers = status.get("traffic_checkers") or []
    states = status.get("traffic_states") or {}
    for index, checker in enumerate(checkers, start=1):
        state = states.get(checker.get("id"), "UNKNOWN")
        pins = checker.get("gpio_pins") or []
        zones = ", ".join(checker.get("approach_zones") or [])
        print(f"{index}. {checker.get('label', checker.get('id'))}: {state}")
        print(f"   Areas: {zones or 'not set'} · BCM pins: {pins or 'not set'}")
    print("\nEnter a checker number to change it, R to refresh, or Q to quit.")
    return checkers


def main():
    try:
        while True:
            status = get_signal_status()
            checkers = print_status(status)
            choice = input("Selection: ").strip().lower()
            if choice == "q":
                return 0
            if choice == "r":
                continue
            if not choice.isdigit() or not 1 <= int(choice) <= len(checkers):
                print("Choose one of the listed checker numbers.")
                continue

            checker = checkers[int(choice) - 1]
            state_choice = input(f"Set {checker.get('label', checker.get('id'))} to RED or GREEN? [R/G, B to go back]: ").strip().lower()
            if state_choice == "b":
                continue
            state = {"r": "RED", "red": "RED", "g": "GREEN", "green": "GREEN"}.get(state_choice)
            if state is None:
                print("Enter R for RED, G for GREEN, or B to go back.")
                continue

            result = broker_command({
                "command": "set_traffic_state",
                "checker_id": checker["id"],
                "state": state,
            })
            if not result.get("ok"):
                print(f"Signal change failed: {result.get('error', 'unknown broker error')}")
            else:
                print(f"{checker.get('label', checker['id'])} set to {result['traffic_state']}.")
    except (KeyboardInterrupt, EOFError):
        print("\nTraffic signal terminal closed.")
        return 0
    except (zmq.error.Again, zmq.error.ZMQError, OSError, RuntimeError) as error:
        print(f"Could not reach the traffic broker at {BROKER_CONTROL_URL}: {error}", file=sys.stderr)
        print("Start VERITAS or Start Camera Services in another terminal first.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
