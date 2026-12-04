VERITAS — PROJECT GUIDE
=======================

FIRST USE
---------
1. Double-click Calibrate.bat. Choose 3 to calibrate both cameras.
2. In each camera window, click four or more road-surface landmarks spread across the view. Press S to accept. Click the same landmarks, in the same order, on the reference intersection image. Review the overlay and press S to save.
3. Calibrate TOPDOWN first; it is the main source for violation and pedestrian tracking. FOOT gets its own calibration to assist vehicle and plate matching.
4. Double-click Start VERITAS.bat to build/open the website and start both camera pipelines.

Calibrate.bat writes:
- AI & Camera System/warps2/topdown.npy
- AI & Camera System/warps2/foot.npy
- matching .json files containing the capture size used by each calibration

The camera workers use the saved capture size when opening each camera, so the warp matrix receives the same pixel dimensions used during calibration. Existing .npy files without a matching .json keep the camera's default mode; run Calibrate.bat once for each camera to save its capture size. Calibration targets the 640 x 640 coordinate space used by road_zones/test.json. Q cancels without replacing the current file. Use the same physical road points on the camera and reference views, in the same order.

RUNNING THE PROJECT
-------------------
Windows full startup: double-click Running/Start VERITAS.bat.
Camera/API services only: double-click Running/Start Camera Services.bat.
Raspberry Pi: follow Running/CODE TO RUN RASPI.txt from the project folder. The launcher is Running/Run VERITAS on Raspberry Pi.py; choose calibrate, services, or full.

FOLDERS
-------
AI & Camera System       Camera app, model, road zones and calibration files.
Server & Connections     FastAPI, camera bridge, Google Apps Script and shared definitions.
Website                  Website source, compatibility pages and built website.
Running                  Windows and Raspberry Pi launchers and setup guides.

PACKAGE NOTES
-------------
Website dependencies install from Website/package-lock.json when needed. Installed node_modules and Supabase CLI temporary metadata are not shipped.
On first Windows camera startup, the launcher creates a local FastAPI .env with a random ingest key. For saved violations to reach the website, set the same INGEST_KEY in the Apps Script project's Script properties. FastAPI reads the Apps Script /exec URL from the website configuration automatically; an explicit BACKEND_URL in API/.env overrides it. Keep API/.env private and do not add it to a shared ZIP. FastAPI logs relay setup errors and rejected deliveries.
The legacy website assets remain for routes that still depend on them. Website/Published Website is generated output and is retained for Raspberry Pi startup.
