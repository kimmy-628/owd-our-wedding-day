"""테스트용: 브라우저의 Tesseract.js 대신 같은 엔진(Tesseract 5)으로 글자를 읽어 JSON 으로 돌려줌.
사용: python3 ocr_helper.py <이미지> <left> <top> <width> <height> <psm> [whitelist]
브라우저 쪽과 같은 전처리: 흑백 → 175 기준 이진화 → 확대. 좌표는 원본 이미지 기준으로 돌려줌."""
import json, sys
import pytesseract
from PIL import Image

path, left, top, width, height, psm = sys.argv[1], *map(int, sys.argv[2:7])
white = sys.argv[7] if len(sys.argv) > 7 else ''
im = Image.open(path).convert('L')
if width <= 0 or height <= 0:
    left, top, width, height = 0, 0, im.width, im.height
crop = im.crop((left, top, left + width, top + height)).point(lambda v: 0 if v < 175 else 255)
scale = 1.5 if width * height > 400_000 else 2.0
crop = crop.resize((int(crop.width * scale), int(crop.height * scale)), Image.LANCZOS)
cfg = f'--psm {psm}' + (f' -c tessedit_char_whitelist={white}' if white else '')
d = pytesseract.image_to_data(crop, lang='kor+eng', config=cfg, output_type=pytesseract.Output.DICT)
words = []
for i, t in enumerate(d['text']):
    if not t.strip():
        continue
    x0 = left + d['left'][i] / scale; y0 = top + d['top'][i] / scale
    words.append({'text': t, 'x0': round(x0), 'y0': round(y0),
                  'x1': round(x0 + d['width'][i] / scale), 'y1': round(y0 + d['height'][i] / scale)})
print(json.dumps({'width': im.width, 'height': im.height, 'words': words}, ensure_ascii=False))
