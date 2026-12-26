// 金融工作台 · 本机服务器（零依赖，Node 20 以上）
//   node server.mjs                      打开 http://127.0.0.1:4173
//   PORT、HOST、DATA_DIR                 端口、监听地址、数据目录（默认 .data）
//   DEEPSEEK_API_KEY、DEEPSEEK_MODEL     AI 功能；密钥也可以在页面里临时填写
//   ALLOW_HOSTS                          开放给局域网时额外允许的主机名，逗号分隔
import { createApp } from './server/app.mjs';
import { isLoopback } from './server/http.mjs';

const port = Number(process.env.PORT) || 4173;
const host = process.env.HOST || '127.0.0.1';
const shown = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host.includes(':') ? `[${host}]` : host;

const server = createApp({ host });
server.on('error', e => {
  const retry = process.platform === 'win32' ? `$env:PORT=${port + 1}; node server.mjs（PowerShell）` : `PORT=${port + 1} node server.mjs`;
  console.error(e.code === 'EADDRINUSE' ? `端口 ${port} 已被占用，换一个再试：${retry}` : `启动失败：${e.message}`);
  process.exit(1);
});
server.listen(port, host, () => {
  console.log(`金融工作台已启动：http://${shown}:${port}/ （按 Ctrl+C 停止）`);
  if (!isLoopback(host)) console.warn('注意：同一网络里的其他设备也能访问这个地址，读写你保存的数据，并借用你设置的 AI 密钥发请求。只在信任的网络里这样用。');
});
