// 브라우저가 저장소를 막으면 읽기만 해도 오류가 난다. 그때는 이 탭이 열려 있는 동안만 기억한다.
const spare = new Map<string, string>();
export const device = {
  get(key: string): string | null { try { return spare.get(key) ?? localStorage.getItem(key); } catch { return null; } },
  set(key: string, value: string) { try { localStorage.setItem(key, value); spare.delete(key); } catch { spare.set(key, value); } },
};
