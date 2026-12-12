"""HF Lab v0.4.8 OpenCV/ONNX replay and legacy-only pilot diagnostics."""
import argparse
import bisect
import csv
import hashlib
import json
import math
from pathlib import Path
import statistics
import sys
from datetime import datetime, timezone

CONFIG = Path(__file__).with_name('study_config.json')

def study():
    return json.loads(CONFIG.read_text(encoding='utf-8'))


def rows(path):
    with Path(path).open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def csvout(path, values):
    keys = list(values[0]) if values else ["status"]
    with Path(path).open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, keys)
        writer.writeheader()
        writer.writerows(values)


def sha(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as file:
        for block in iter(lambda: file.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def number(x):
    n = float(x)
    if not math.isfinite(n):
        raise ValueError("nonfinite input")
    return n


def assessment(args):
    angles = rows(args.angles)
    events = rows(args.events)
    sync = rows(args.sync)
    expected = {f"C{i}" for i in range(1, 7)}
    output = {"protocol": "hf-lite-shrug-1", "scope": args.scope, "version": args.revision, "reviewer": args.reviewer,
              "model_sha256": sha(args.model), "checked_utc": datetime.now(timezone.utc).isoformat(), "angle": {},
              "reference": [{"description": item.name, "sha256": sha(item)} for item in args.reference]}
    if len({x["sha256"] for x in output["reference"]}) < 2:
        raise ValueError("provide at least two distinct ground truth source files")
    for view in ("side", "front"):
        selected = [r for r in angles if r["view"] == view]
        deviations = [number(r["yolo_deg"]) - number(r["goniometer_deg"]) for r in selected]
        target = {number(r["target_deg"]) for r in selected}
        if len(deviations) < 3 or not {0, 45, 90}.issubset(target):
            raise ValueError(f"missing calibrated 0/45/90 for {view}")
        mae = statistics.mean(abs(x) for x in deviations)
        rmse = math.sqrt(statistics.mean(x*x for x in deviations))
        peak = max(abs(x) for x in deviations)
        output["angle"][view] = {"n": len(deviations), "mae": mae, "rmse": rmse, "max": peak, "pass": mae <= 10 and rmse <= 12 and peak <= 20}
    positives = [r for r in events if r["kind"] == "cycle"]
    negatives = [r for r in events if r["kind"] == "negative"]
    if len({(r["trial_id"], r["cycle"]) for r in positives}) != len(positives):
        raise ValueError("duplicate event reference")
    if not expected.issubset({r["condition"] for r in positives}) or any(
        int(r["cycle"]) not in (1, 2) or number(r["true_start_ms"]) >= number(r["true_end_ms"])
        or number(r["pred_start_ms"]) >= number(r["pred_end_ms"]) for r in positives
    ):
        raise ValueError("event reference requires valid 2 cycles across each condition")
    start = max(abs(number(r["pred_start_ms"])-number(r["true_start_ms"])) for r in positives)
    end = max(abs(number(r["pred_end_ms"])-number(r["true_end_ms"])) for r in positives)
    false_positives = sum(int(r["false_positives"]) for r in negatives)
    if args.start_tolerance_ms <= 0 or args.end_tolerance_ms <= 0:
        raise ValueError("provide positive, research-approved event thresholds")
    output["events"] = {"n_positive": len(positives), "n_negative": len(negatives),
                        "approved_start_error_ms":args.start_tolerance_ms, "approved_end_error_ms":args.end_tolerance_ms,
                        "max_start_error_ms": start,
                        "max_end_error_ms": end, "false_positives": false_positives,
                        "release_proxy_validated": len(positives)>=12 and end<=args.end_tolerance_ms and len(negatives)>=1 and false_positives==0,
                        "pass": len(positives)>=12 and len(negatives)>=1 and start<=args.start_tolerance_ms and end<=args.end_tolerance_ms and false_positives==0}
    if not expected.issubset({r["condition"] for r in sync}) or len({r["trial_id"] for r in sync}) != len(sync):
        raise ValueError("independent sync evidence needs a distinct recorded trial for all six conditions")
    rmax = max(abs(number(r[f"{view}_independent_residual_ms"])) for r in sync for view in ("side","front"))
    output["sync"] = {"n": len(sync), "max_independent_residual_ms": rmax, "pass": rmax<=100}
    args.out.write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: output[k] for k in ("angle","events","sync")}, ensure_ascii=True))


def time_angle(row):
    try:
        t = number(row["t"]) if "t" in row else number(row["t_s"])*1000
        angle = number(row["angle_deg"])
    except (ValueError, KeyError, TypeError):
        return None
    good = row.get("quality")=="valid" if "quality" in row else row.get("ok") in ("1", "True","true")
    return (t,angle) if good else None


def compare(args):
    live = sorted(x for row in rows(args.current) if (x:=time_angle(row)))
    reference = sorted(x for row in rows(args.reference) if (x:=time_angle(row)))
    times = [t for t,a in reference]
    pairs = []
    for t,a in live:
        if t < args.start_ms or args.end_ms is not None and t >= args.end_ms:
            continue
        ix = bisect.bisect_left(times,t)
        candidates = [reference[i] for i in (ix-1,ix) if 0<=i<len(reference)]
        if candidates:
            rt,ra = min(candidates,key=lambda x: abs(x[0]-t))
            if abs(rt-t)<=args.match_ms:
                pairs.append({"lite_time_ms":t,"reference_time_ms":rt,"lite_angle_deg":a,"reference_angle_deg":ra,"difference_deg":a-ra})
    if not pairs:
        raise ValueError("no matched valid frames")
    csvout(args.out,pairs)
    a=max(pairs,key=lambda r:r["lite_angle_deg"])
    b=max(pairs,key=lambda r:r["reference_angle_deg"])
    result={"matched":len(pairs),"lite_valid_rows":len(live),"prior_valid_rows":len(reference),
            "mae_deg":statistics.mean(abs(x["difference_deg"]) for x in pairs),
            "rmse_deg":math.sqrt(statistics.mean(x["difference_deg"]**2 for x in pairs)),
            "peak_difference_deg":a["lite_angle_deg"]-b["reference_angle_deg"],
            "peak_time_difference_ms":a["lite_time_ms"]-b["reference_time_ms"],
            "comparison_only":"prior-model agreement; no assumption of goniometer or actual release ground truth"}
    print(json.dumps(result,indent=2))


def replay(args):
    import cv2
    import numpy as np
    try:
        import onnxruntime as ort
    except ImportError as exc:
        raise SystemExit("OpenCV replay requires onnxruntime, cv2 and numpy in the analysis environment.") from exc

    available = ort.get_available_providers()
    desired = [k for k in ("CUDAExecutionProvider","DmlExecutionProvider","CPUExecutionProvider") if k in available]
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    session = ort.InferenceSession(str(args.model),sess_options=opts,providers=desired)
    image = cv2.VideoCapture(str(args.video))
    if not image.isOpened():
        raise ValueError("video cannot be decoded")
    source_fps = image.get(cv2.CAP_PROP_FPS)
    if not math.isfinite(source_fps) or source_fps<=0:
        raise ValueError("source FPS missing")
    side = 'left' if args.subject in study()['left_hand_participants'] else 'right'
    indices = [5,7,11,9] if side=="left" else [6,8,12,10]
    expected = 1000/args.hz
    results = []
    prior = None
    previous_pts=-1.0
    last_sample = float("-inf")
    i=0
    height=width=0
    try:
        while True:
            ok,frame=image.read()
            if not ok:
                break
            pts = image.get(cv2.CAP_PROP_POS_MSEC)
            if math.isfinite(pts) and pts>previous_pts:
                t=pts
                timestamp_source="opencv_pos_msec"
                previous_pts=pts
            else:
                t=i*1000/source_fps
                timestamp_source="frame_index_fps_estimate"
            i+=1
            if args.stop_ms is not None and t>=args.stop_ms:
                break
            if t<args.start_ms or t-last_sample<expected-1000/source_fps*.5:
                continue
            last_sample=t
            height,width=frame.shape[:2]
            scale=min(640/height,640/width)
            dw,dh=round(width*scale),round(height*scale)
            x,y=(640-dw)//2,(640-dh)//2
            square=np.full((640,640,3),114,np.uint8)
            square[y:y+dh,x:x+dw]=cv2.resize(frame,(dw,dh))
            inp=np.ascontiguousarray(square[:,:,::-1].transpose(2,0,1)[None],dtype=np.float32)/255
            began=datetime.now(timezone.utc)
            raw=session.run(None,{session.get_inputs()[0].name:inp})[0][0]
            if raw.shape[0]==56:
                raw=raw.T
            if raw.shape[-1]!=56:
                raise ValueError("expected YOLO pose output of 56 fields")
            candidates=raw[raw[:,4]>=.25]
            box=candidates[:,:4].copy()
            if box.size:
                box[:,:2]-=box[:,2:]/2
            keep=cv2.dnn.NMSBoxes(box.tolist(),candidates[:,4].tolist(),.25,.45)
            qualified=[]
            for j in np.asarray(keep,dtype=int).flat:
                points=candidates[j,5:].reshape(17,3)[indices].copy()
                points[:,0]=(points[:,0]-x)/(dw/width)
                points[:,1]=(points[:,1]-y)/(dh/height)
                sizes=np.linalg.norm(points[[1,2,3],:2]-points[[0,0,1],:2],axis=1)
                cx=(points[0,:2]+points[2,:2])/2
                if prior is not None and (np.linalg.norm(cx-prior[0])>=.65*prior[1] or not .62<sizes[1]/prior[1]<1.55):
                    continue
                qualified.append((points,sizes,cx))
            quality="pose_missing_or_ambiguous"
            angle=shrug=None
            qpoints={}
            if len(qualified)==1 and (prior is not None or len(keep)==1):
                points, (arm,torso,forearm),cx=qualified[0]
                for tag,point in zip(("shoulder","elbow","hip","wrist"),points):
                    for dim,v in zip(("x","y","c"),point):
                        qpoints[f"{tag}_{dim}"]=round(float(v),6)
                if np.all(points[:,2]>=.5) and np.all(points[:,:2]>=0) and np.all(points[:,0]<width) and np.all(points[:,1]<height) and \
                  torso>=.1*min(width,height) and .13<=arm/torso<=1.25 and .09<=forearm/torso<=1.30:
                    a=points[1,:2]-points[0,:2]
                    b=points[2,:2]-points[0,:2]
                    v=math.degrees(math.acos(np.clip(np.dot(a,b)/(arm*torso),-1,1)))
                    if prior is not None and t-prior[3]<160 and abs(v-prior[2])>42:
                        quality="keypoint_jump"
                    else:
                        angle=v
                        shrug=float(points[2,1]-points[0,1])/min(width,height)
                        prior=(cx,torso,v,t)
                        quality="valid"
                else:
                    quality="keypoints_or_geometry_unreliable"
            results.append(dict(t=t,video_time_ms=t,source_media_time_ms=t,frame_index=i,view=args.view,operation_side=side,
                timestamp_source=timestamp_source,quality=quality,angle_deg=angle,shrug_metric=shrug,
                inference_ms=(datetime.now(timezone.utc)-began).total_seconds()*1000,**{k:qpoints.get(k) for k in
                    [f"{tag}_{dim}" for tag in ("shoulder","elbow","hip","wrist") for dim in ("x","y","c")]}))
    finally:
        image.release()
    for n,r in enumerate(results):
        value=r["angle_deg"]
        if value is not None and 0<n<len(results)-1 and all(
            k["angle_deg"] is not None and abs(r["t"]-k["t"])<=130 for k in (results[n-1],results[n+1])
        ):
            r["angle_smoothed_deg"]=statistics.median([results[n-1]["angle_deg"],value,results[n+1]["angle_deg"]])
        else:
            r["angle_smoothed_deg"]=value
    for row in results:
        row['design_version'] = args.design_version
    csvout(args.out,results)
    report={"frames":len(results),"valid":sum(r["quality"]=="valid" for r in results),"provider":session.get_providers(),
            "source_fps":source_fps,"video_width":width,"video_height":height,"model_sha256":sha(args.model),"video_sha256":sha(args.video)}
    print(json.dumps(report,indent=2))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    commands=parser.add_subparsers(dest="program",required=True)
    p=commands.add_parser("validate", aliases=['validate-legacy'], help='Historical pilot diagnostic only; formal-v2 never requires this')
    for k in ("angles","events","sync","model","out"):
        p.add_argument("--"+k,type=Path,required=True)
    p.add_argument("--reference",type=Path,action="append",required=True)
    p.add_argument("--start-tolerance-ms",type=number,required=True)
    p.add_argument("--end-tolerance-ms",type=number,required=True)
    for k in ("scope","reviewer","revision"):
        p.add_argument("--"+k,required=True)
    p.set_defaults(run=assessment)
    p=commands.add_parser("compare")
    for k in ("current","reference","out"):
        p.add_argument("--"+k,type=Path,required=True)
    p.add_argument("--match-ms",type=float,default=70)
    p.add_argument("--start-ms",type=float,default=0)
    p.add_argument("--end-ms",type=float)
    p.set_defaults(run=compare)
    p=commands.add_parser("replay")
    for k in ("video","model","out"):
        p.add_argument("--"+k,type=Path,required=True)
    p.add_argument("--view",choices=("side","front"),required=True)
    p.add_argument("--subject",choices=tuple(f'P{i}' for i in range(1,study()['participant_count']+1)),required=True)
    p.add_argument('--design-version', choices=[*study()['designs'], 'unconfirmed'], default='unconfirmed')
    p.add_argument("--hz",type=float,default=15)
    p.add_argument("--start-ms",type=float,default=0)
    p.add_argument("--stop-ms",type=float)
    p.set_defaults(run=replay)
    args=parser.parse_args()
    if hasattr(args,"hz") and not 0<args.hz<=30:
        parser.error("hz must be in (0, 30]")
    args.run(args)


if __name__=="__main__":
    main()
