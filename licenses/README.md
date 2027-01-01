# 모세스캔에 담긴 오픈소스

| 이름 | 쓰임 | 라이선스 | 원문 |
|---|---|---|---|
| OpenCV 4.12 (OpenCV.js, npm @techstark/opencv-js 4.12.0-release.1) | 종이 찾기, 펴기, 보정 | Apache License 2.0 | opencv_LICENSE.txt |
| Tesseract.js 7.0.0 | 글자 읽기 | Apache License 2.0 | tesseract.js_LICENSE.txt, tesseract.js_bundled_notices.txt |
| Tesseract.js-core (Tesseract OCR, Leptonica 포함) | 글자 읽기 엔진 | Apache License 2.0 (Leptonica 는 BSD 2-Clause) | tesseract.js-core_LICENSE.txt |
| 한국어·영어 학습 자료 (npm @tesseract.js-data/kor, eng 1.0.0 / tesseract-ocr tessdata) | 글자 읽기 | 패키지 표기 MIT, 원 자료 Apache License 2.0 | https://github.com/tesseract-ocr/tessdata_best |
| libheif 1.23 (libheif-js 1.23.7, libde265 포함) | 고효율 사진(HEIC) 열기 | GNU LGPL 3.0 | libheif-js_LICENSE.txt, libheif_LICENSE.txt. 소스: https://github.com/catdad-experiments/libheif-js , https://github.com/strukturag/libheif , https://github.com/strukturag/libde265 |

libheif 는 `vendor/heif/libheif-bundle.js` 한 파일로 따로 있어서, 같은 방식으로 만든 다른 판으로 바꿔 넣을 수 있습니다.

모두 고치지 않은 파일 그대로 담았습니다.
모세스캔의 화면과 보정 코드에는 따로 공개 라이선스를 붙이지 않았습니다.
