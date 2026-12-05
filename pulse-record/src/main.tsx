import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { bootstrapContent } from './domain/content-runtime'

/**
 * 先取内容，再渲染。
 *
 * ⚠️ 顺序不能反：各 domain 模块在**初始化时**就把 doses／drugs／规则／脉象图索引算好了，
 * 渲染后再替换数据不会重建索引（页面还是旧值）。所以这里是
 * `await bootstrapContent()` → **动态** `import('./App')`，
 * 让 App 那一整串模块在内容就位之后才第一次执行。
 *
 * `bootstrapContent()` 永远 resolve（超时／离线都回落打包快照），不会白屏。
 */
async function start() {
  await bootstrapContent()
  const { default: App } = await import('./App')
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void start()
