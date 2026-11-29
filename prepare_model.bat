@echo off
cd /d "%~dp0"
if exist yolo11n-pose.onnx (
 echo Model already exists. No export needed.
 pause
 exit /b 0
)
py -m pip install ultralytics onnx
if errorlevel 1 goto fail
py export_model.py
if errorlevel 1 goto fail
if not exist yolo11n-pose.onnx goto fail
echo Model ready. Upload it with the website files.
pause
exit /b 0
:fail
echo Model preparation failed. Check Python and internet connection.
pause
exit /b 1
