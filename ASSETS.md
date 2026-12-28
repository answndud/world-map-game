# 자료의 출처와 이용 조건

원본은 `tools/fetch-raw.sh` 로 받고, 화면에 쓰는 파일은 `tools/build-data.mjs` , `tools/build-flags.mjs`, `tools/build-font.mjs` 로 만듭니다.

| 자료 | 출처 | 조건 | 바꾼 것 |
|---|---|---|---|
| 국경, 분쟁 지역, 지형 음영 | [Natural Earth](https://www.naturalearthdata.com/) 1:50m (독도는 1:10m) | 퍼블릭 도메인 | 선을 단순하게 하고, 분쟁 지역을 나라에서 뗐습니다. 지형은 줄이고 어둡게 했습니다. |
| 밤의 불빛 | NASA Earth Observatory, Black Marble 2016 (Suomi NPP VIIRS) | [NASA 이미지 이용 지침](https://www.nasa.gov/nasa-brand-center/images-and-media/) | 줄이고, 화면에서 색을 입혔습니다. |
| 국기 | [Flagpedia / flagcdn](https://flagpedia.net/) | 퍼블릭 도메인 | 작은 WebP로 바꿨습니다. |
| 인구 (2024년) | World Bank, [World Development Indicators](https://datacatalog.worldbank.org/search/dataset/0037712/world-development-indicators), SP.POP.TOTL | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | 바티칸은 자료에 없어 따로 넣었습니다. |
| 글꼴 고운바탕 | [The Gowun Batang Project Authors](https://github.com/yangheeryu/Gowun-Batang) | [SIL OFL 1.1](web/public/fonts/OFL.txt) | 쓰는 글자만 남겼습니다. |

NASA는 이 게임을 만들거나 보증하지 않았습니다.

아주 작은 나라의 둥근 불빛은 위성 자료가 아닙니다. 위성 그림에서 보이지 않을 만큼 작아서 화면에서 따로 그립니다.
