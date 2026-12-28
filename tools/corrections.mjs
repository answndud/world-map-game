// 옛 데이터(data/source-countries.json)에서 고친 값.
// 수도 기준: 현재 헌법이나 법령이 정한 곳, 여러 곳이면 행정부가 있는 곳.
export const corrections = {
  BDI: { capital: '기테가', capitalEn: 'Gitega', lat: -3.43, lon: 29.93 },
  BOL: { capital: '수크레', capitalEn: 'Sucre', lat: -19.04, lon: -65.26 },
  DMA: { name: '도미니카 연방' },
  GNQ: { capital: '시우다드데라파스', capitalEn: 'Ciudad de la Paz', lat: 1.59, lon: 10.82 },
  GRD: { lat: 12.05, lon: -61.75 },
  KWT: { capital: '쿠웨이트시티' },
  LKA: { capital: '스리자야와르데네푸라코테', capitalEn: 'Sri Jayawardenepura Kotte', lat: 6.9, lon: 79.92 },
  PLW: { capitalEn: 'Ngerulmud', lat: 7.5, lon: 134.62 },
  TUR: { name: '튀르키예', nameEn: 'Türkiye' },
  UKR: { capitalEn: 'Kyiv' },
};

// 수도 문제에서 빼는 나라: 수도를 두고 다툼이 있거나, 공식 수도가 없거나, 이름에 답이 보인다.
export const noCapitalQuiz = {
  ISR: '국제적으로 다툼이 있음',
  NRU: '공식 수도가 없음',
  ...Object.fromEntries(
    ['DJI', 'GTM', 'KWT', 'LUX', 'MCO', 'MEX', 'PAN', 'SGP', 'SMR', 'STP', 'VAT'].map((c) => [c, '수도 이름에 나라 이름이 있음']),
  ),
};

// 국기 문제에서 빼는 나라: 다른 나라 국기와 눈으로 구별하기 어렵다.
export const noFlagQuiz = ['TCD', 'ROU', 'IDN', 'MCO'];

// Natural Earth 코드가 ISO 코드와 다른 곳
export const mapCodeToIso = { SDS: 'SSD' };

// 어느 나라로도 판정하지 않는 분쟁 지역 (Natural Earth 1:50m breakaway/disputed 레이어의 BRK_A3)
export const disputed = {
  B00: '인도·중국 국경 지역', B01: '인도·중국 국경 지역', B02: '인도·중국 국경 지역',
  B03: '인도·중국 국경 지역', B04: '인도·중국 국경 지역',
  B05: '카슈미르', B06: '카슈미르', B07: '아크사이친', B08: '카슈미르', C01: '카슈미르', B45: '시아첸 빙하',
  B13: '아비에이', B14: '프랑스령 기아나·수리남 국경 지역', B15: '가이아나·수리남 국경 지역',
  B16: '골란고원', B17: '일레미 삼각지대', B19: '서사하라', B20: '북키프로스',
  B29: '쿠릴 열도 남부', B30: '소말릴란드', B35: '압하지야', B36: '트란스니스트리아', B37: '남오세티야',
  B89: '크림반도', C02: '도네츠크', C03: '루한스크',
};
// 같은 레이어에 있지만 관할하는 나라의 땅으로 두는 곳
export const notDisputed = {
  B38: 'AZE', // 나고르노카라바흐: 2023년 이후 아제르바이잔이 관할하고 자칭 공화국은 해체됨
  C04: 'MYS', // 사바주 동부
};
