# 서버에 접속하는 방법. push.sh 와 token.sh 가 읽는다. git에 올리지 않는 deploy/server 에 "사용자@서버 -i 키파일" 처럼 적는다.
[ -s deploy/server ] || { echo "deploy/server 에 '사용자@서버 -i 키파일' 처럼 적는다" >&2; exit 1; }
read -ra server_options < deploy/server
server() { ssh -o StrictHostKeyChecking=yes "${server_options[@]:1}" "${server_options[0]}" "$@"; }
