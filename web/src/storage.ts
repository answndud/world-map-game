// 브라우저가 저장소를 막으면 읽기만 해도 오류가 난다. 그때는 이 탭이 열려 있는 동안만 기억한다.
function safe(name: 'localStorage' | 'sessionStorage') {
  const spare = new Map<string, string>();
  return {
    get(key: string): string | null { try { return spare.get(key) ?? window[name].getItem(key); } catch { return null; } },
    set(key: string, value: string) { try { window[name].setItem(key, value); spare.delete(key); } catch { spare.set(key, value); } },
    clear() { spare.clear(); try { window[name].clear(); } catch { /* 지울 것이 없다 */ } },
  };
}
export const device = safe('localStorage'), tab = safe('sessionStorage');
