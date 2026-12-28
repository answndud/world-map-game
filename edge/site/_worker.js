// _routes.json 에 적은 주소만 여기로 온다. 나머지 파일은 Pages가 바로 보내며 하루 한도에 들지 않는다.
export default { fetch: (request, env) => env.GATE.fetch(request) };
