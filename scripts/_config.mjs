// 所有冒烟/自检脚本共享的基准地址。
// dev 与 preview 在 vite.config.ts 中均绑定 5173，故默认走 5173。
// 可用 BASE_URL 环境变量覆盖（例如跑在别的端口或线上地址）。
export const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
