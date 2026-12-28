import sharp from 'sharp';

/** 불빛의 90%가 그림의 긴 쪽에서 차지하는 비율. 멀리 떨어진 땅 때문에 본토가 작아지면 뚝 떨어진다 */
export async function lightSpread(file) {
  const { data, info } = await sharp(file).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  const cols = new Float64Array(info.width), rows = new Float64Array(info.height);
  data.forEach((v, i) => { if (v > 40) { cols[i % info.width] += v; rows[Math.floor(i / info.width)] += v; } });
  const span = (h) => {
    const sum = h.reduce((a, b) => a + b, 0);
    let a = 0, b = h.length - 1;
    for (let s = 0; (s += h[a]) < sum * 0.05; a++);
    for (let s = 0; (s += h[b]) < sum * 0.05; b--);
    return (b - a) / h.length;
  };
  return Math.max(span(cols), span(rows));
}

/** 불빛 문제로 낼 수 있는 가장 적은 양. 몽골(156)과 니제르(201)는 점 몇 개뿐이라 알아볼 수 없고, 칠레(722)는 모양이 보인다 */
export const MIN_LIGHT = 600;

/** 480×480 그림에서 눈에 띄게 밝은 픽셀의 수 */
export async function lightAmount(file) {
  const data = await sharp(file).extractChannel(0).raw().toBuffer();
  return data.reduce((n, v) => n + (v > 60 ? 1 : 0), 0);
}
