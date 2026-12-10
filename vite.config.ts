import { defineConfig, loadEnv } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const { API_HOST, API_PORT } = loadEnv(mode, process.cwd(), ['API_HOST', 'API_PORT'])
  const target = 'http://' + (API_HOST && API_HOST !== '0.0.0.0' ? API_HOST : '127.0.0.1') + ':' + (API_PORT || 3001)
  const proxy = { '/api': target, '/previews': target, '/review-bridge.js': target }
  return {
    plugins: [react(), tailwindcss()],
    define: { 'import.meta.env.VITE_RMC_VERCEL': JSON.stringify(process.env.VERCEL === '1') },
    server: {
      host: 'localhost', port: 5173, strictPort: true, proxy,
      fs: {
        deny: [
          '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml',
          '**/.git/**', '**/*.sqlite*',
        ],
      },
    },
    preview: { host: 'localhost', port: 5173, strictPort: true, proxy },
  }
})
