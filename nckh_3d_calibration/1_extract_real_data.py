#!/usr/bin/env python3
"""
Bước 1: Trích xuất dữ liệu 100% người Việt thật từ file Excel (so_do_nguoi_dung_30_v2.xlsx)
sang file CSV ẩn danh (không lưu tên thật, không lưu ảnh — chuẩn Privacy-First NCKH).
"""
import csv
import os
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

EXCEL_PATH = Path(r"D:\fitvision-3d\TAI_LIEU_NCKH_AI\so_do_nguoi_dung_30_v2.xlsx")
OUT_CSV = Path(r"D:\fitvision-3d\nckh_3d_calibration\data\real_subjects_vn.csv")

METRICS = [
    "chest",
    "waist",
    "hip",
    "shoulder",
    "sleeve",
    "bicep",
    "wrist",
    "thigh",
    "calf",
    "ankle",
    "inseam",
]

METRIC_LABELS_VI = {
    "chest": "Vòng ngực",
    "waist": "Vòng eo",
    "hip": "Vòng mông/hông",
    "shoulder": "Rộng vai",
    "sleeve": "Dài tay áo",
    "bicep": "Vòng bắp tay",
    "wrist": "Vòng cổ tay",
    "thigh": "Vòng đùi",
    "calf": "Vòng bắp chân",
    "ankle": "Vòng cổ chân",
    "inseam": "Dài chân trong",
}


def read_sheet_rows(xlsx_path: Path, sheet_name: str):
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(xlsx_path, "r") as z:
        wb = ET.fromstring(z.read("xl/workbook.xml"))
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        rmap = {r.attrib["Id"]: r.attrib["Target"] for r in rels}

        target = None
        for s in wb.findall(".//m:sheet", ns):
            if s.attrib["name"] == sheet_name:
                rid = s.attrib["{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"]
                target = "xl/" + rmap[rid].lstrip("/")
                break
        if not target:
            raise ValueError(f"Không tìm thấy sheet '{sheet_name}' trong {xlsx_path}")

        ss = []
        if "xl/sharedStrings.xml" in z.namelist():
            sst = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in sst.findall("m:si", ns):
                ss.append("".join(t.text or "" for t in si.findall(".//m:t", ns)))

        root = ET.fromstring(z.read(target))
        rows = []
        for r in root.findall(".//m:sheetData/m:row", ns):
            vals = []
            for c in r.findall("m:c", ns):
                t = c.attrib.get("t")
                v = c.find("m:v", ns)
                if v is None:
                    vals.append("")
                elif t == "s":
                    vals.append(ss[int(v.text)])
                else:
                    vals.append(v.text)
            rows.append(vals)
        return rows


def to_float(val: str):
    try:
        return float(val)
    except (ValueError, TypeError):
        return None


def main():
    if not EXCEL_PATH.exists():
        raise FileNotFoundError(f"Không tìm thấy file Excel: {EXCEL_PATH}")

    rows = read_sheet_rows(EXCEL_PATH, "DuLieu_30Mau")
    records = []

    # Dòng 5..34 (index 4..33) là 30 mẫu đo
    for r in rows[4:34]:
        if len(r) < 61:
            continue
        stt = r[0].strip()
        gender_raw = r[3].strip().lower()
        height_cm = to_float(r[4])
        weight_kg = to_float(r[5])
        gt_vals = [to_float(r[6 + i]) for i in range(11)]
        img_vals = [to_float(r[17 + i]) for i in range(11)]
        male_vals = [to_float(r[28 + i]) for i in range(11)]
        female_vals = [to_float(r[39 + i]) for i in range(11)]
        neu_vals = [to_float(r[50 + i]) for i in range(11)]

        if not stt or height_cm is None or weight_kg is None:
            continue
        if any(v is None for v in gt_vals) or any(v is None for v in img_vals):
            continue

        is_female = 1 if ("nữ" in gender_raw or "nu" in gender_raw or "female" in gender_raw) else 0
        smpl_vals = female_vals if is_female == 1 else male_vals
        if any(v is None for v in smpl_vals):
            continue

        bmi = round(weight_kg / ((height_cm / 100.0) ** 2), 2)
        rec = {
            "subject_id": stt,
            "gender": is_female,  # 0 = Nam, 1 = Nữ
            "height_cm": height_cm,
            "weight_kg": weight_kg,
            "bmi": bmi,
        }
        for i, m in enumerate(METRICS):
            rec[f"gt_{m}"] = gt_vals[i]
            rec[f"img_{m}"] = img_vals[i]
            rec[f"smpl_{m}"] = smpl_vals[i]
            rec[f"neu_{m}"] = neu_vals[i] if neu_vals[i] is not None else smpl_vals[i]
        records.append(rec)

    OUT_CSV.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = (
        ["subject_id", "gender", "height_cm", "weight_kg", "bmi"]
        + [f"gt_{m}" for m in METRICS]
        + [f"img_{m}" for m in METRICS]
        + [f"smpl_{m}" for m in METRICS]
        + [f"neu_{m}" for m in METRICS]
    )
    with open(OUT_CSV, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(records)

    n_male = sum(1 for x in records if x["gender"] == 0)
    n_female = sum(1 for x in records if x["gender"] == 1)

    # Tính nhanh MAE gốc để đối chiếu với sheet TongHop_DanhGia
    img_errs, smpl_errs, main3_errs = [], [], []
    for x in records:
        for i, m in enumerate(METRICS):
            img_errs.append(abs(x[f"img_{m}"] - x[f"gt_{m}"]))
            e = abs(x[f"smpl_{m}"] - x[f"gt_{m}"])
            smpl_errs.append(e)
            if i < 3:
                main3_errs.append(e)

    print(f"[OK] Đã trích xuất {len(records)} mẫu người Việt thật ({n_male} Nam, {n_female} Nữ) -> {OUT_CSV}")
    print(f"     Baseline 1 (Chỉ ảnh - raw)          : MAE 11 chỉ số = {sum(img_errs)/len(img_errs):.2f} cm")
    print(f"     Baseline 2 (Nhập H/W + Đúng giới)   : MAE 11 chỉ số = {sum(smpl_errs)/len(smpl_errs):.2f} cm | MAE 3 vòng chính = {sum(main3_errs)/len(main3_errs):.2f} cm")


if __name__ == "__main__":
    main()
