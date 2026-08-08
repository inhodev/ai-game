import { defineConfig } from 'vite';

// GitHub Pages 배포 시 저장소 이름을 base 로 준다.
// - 로컬 dev / preview: '/'
// - GitHub Actions: BASE_PATH=/<repo>/ 환경변수 주입 (workflow 참조)
const base = process.env.BASE_PATH ?? '/';

export default defineConfig({
  base,
  build: {
    target: 'es2020',
    assetsInlineLimit: 8192,
    chunkSizeWarningLimit: 1500,
  },
  server: { host: true, port: 5173 },
});
