/** 공유 창을 열거나 글을 복사한다 */
export async function send(text: string, url: string): Promise<'shared' | 'copied' | 'failed'> {
  // 컴퓨터의 공유 창은 쓰는 사람이 적고 메신저로 이어지지 않아 복사가 낫다
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ text, url }); return 'shared'; } catch (e) { if ((e as Error).name === 'AbortError') return 'shared'; }
  }
  try { await navigator.clipboard.writeText(`${text}\n${url}`); return 'copied'; } catch { return 'failed'; }
}
