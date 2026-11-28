VERITAS PROJECT STRUCTURE
=========================

Calibrate.bat                      Builds TOPDOWN and FOOT .npy warp files
Start VERITAS.bat                  Main Windows one-click launcher
Start Camera Services.bat          Starts the local camera/API services
Start VERITAS on Raspberry Pi.sh   Raspberry Pi service and website launcher

AI & Camera System/                Electron/Python camera application, model and calibration
  assets/calibration_reference.png Reference coordinate image for camera calibration
  warps2/                           topdown.npy and foot.npy consumed by veritascli.py
Server & Connections/API/          FastAPI relay, local data store and event processing
Server & Connections/Camera Bridge/ Camera workers, broker and calibration CLI
Server & Connections/Google Apps Script/ Apps Script website/database endpoints
Server & Connections/Shared Definitions/ Shared API event contracts
Website/                           React/Vite source plus compatibility assets
Website/Published Website/         Built static website for Pi hosting
Google Apps Script/                          Migrations, import utilities and Edge Function source

The main Windows launcher builds Website/Published Website before serving it. The Pi launcher uses the already-built website there.
