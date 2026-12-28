#!/usr/bin/env bash
# 원본 자료를 data/raw 에 받는다. 출처와 이용 조건은 ASSETS.md 에 있다.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p data/raw/flags && cd data/raw
NE=https://naciscdn.org/naturalearth
NASA=https://assets.science.nasa.gov/content/dam/science/esd/eo/images/imagerecords/144000/144897
GF=https://raw.githubusercontent.com/google/fonts/main/ofl/gowunbatang
get() { [ -s "$2" ] || { curl -sSfL --retry 3 -m 300 "$1" -o "$2.part" && mv "$2.part" "$2"; }; }
export -f get

get "$NE/50m/cultural/ne_50m_admin_0_countries.zip" c50.zip &
get "$NE/50m/cultural/ne_50m_admin_0_breakaway_disputed_areas.zip" d50.zip &
get "$NE/10m/cultural/ne_10m_admin_0_disputed_areas.zip" d10.zip &
get "$NE/10m/cultural/ne_10m_populated_places_simple.zip" pp.zip &
get "$NE/50m/raster/SR_50M.zip" sr.zip &
get "$NASA/BlackMarble_2016_3km_gray.jpg" lights.jpg &
get "https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?date=2024&format=json&per_page=400" population.json &
get "$GF/GowunBatang-Regular.ttf" GowunBatang-Regular.ttf &
get "$GF/OFL.txt" GowunBatang-OFL.txt &
wait
for z in c50 d50 d10 pp sr; do [ -d "$z" ] || { mkdir "$z" && unzip -qo "$z.zip" -d "$z"; }; done
grep -o '"iso2":"[A-Z]*"' ../source-countries.json | cut -d'"' -f4 | tr 'A-Z' 'a-z' |
  xargs -P 8 -I{} bash -c 'get https://flagcdn.com/{}.svg flags/{}.svg'
echo "국기 $(ls flags/*.svg | wc -l | tr -d ' ')개"
