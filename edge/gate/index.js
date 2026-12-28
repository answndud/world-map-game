// 게임 서버로 가는 문. 공개 주소가 없고 Pages만 부를 수 있다. VPS와는 Cloudflare 터널로 이어진다.
const passed = ['accept-encoding', 'content-type', 'cookie', 'if-none-match', 'origin', 'sec-fetch-site'];

export default {
  async fetch(request, env) {
    const { pathname, search } = new URL(request.url), headers = new Headers();
    for (const name of passed) if (request.headers.has(name)) headers.set(name, request.headers.get(name));
    // Cloudflare가 적은 값이라 방문자가 지어낼 수 없다. 서버는 이 이름만 믿는다
    headers.set('X-Visitor', request.headers.get('CF-Connecting-IP') ?? '');
    try {
      return await env.VPS.fetch(`http://game.internal:8080${pathname}${search}`, { method: request.method, headers, body: request.body, redirect: 'manual' });
    } catch (error) {
      console.error('서버에 닿지 못했다', error);
      return Response.json({ error: 'server' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
  },
};
