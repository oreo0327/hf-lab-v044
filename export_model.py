from pathlib import Path
from shutil import copy2
from ultralytics import YOLO

root = Path(__file__).resolve().parent
model = YOLO('yolo11n-pose.pt')
exported = Path(model.export(format='onnx', imgsz=640, batch=1, dynamic=False, simplify=False, nms=False, opset=12, half=False))
target = root / 'yolo11n-pose.onnx'
if exported.resolve() != target.resolve():
    copy2(exported, target)
print('Model ready:', target)
