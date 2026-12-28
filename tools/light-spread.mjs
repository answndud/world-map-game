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
