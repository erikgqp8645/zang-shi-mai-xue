import { StrictMode, type ReactElement } from 'react'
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

/** App 是动态 chunk：发布瞬间可能 404（旧 index 已换新、chunk 还在传），重试一次 */
const RETRY_KEY = 'pulse.app-chunk-retry'

function showLoadError() {
  const root = document.getElementById('root')
  if (!root) return
  root.innerHTML = ''
  const box = document.createElement('div')
  box.style.cssText =
    'max-width:520px;margin:18vh auto;padding:0 24px;font:14px/1.9 system-ui,sans-serif;color:#5a5147;text-align:center'
  box.innerHTML =
    '<p style="font-size:15px;color:#3f382f">页面组件没加载成功</p>' +
    '<p>多半是刚发布了新版本，浏览器还拿着旧的资源清单。</p>' +
    '<p><button id="pulse-reload" style="margin-top:8px;padding:6px 18px;border:1px solid #b98a5a;background:transparent;color:#a8552f;border-radius:2px;font:inherit;cursor:pointer">刷新重试</button></p>'
  root.appendChild(box)
  box.querySelector('#pulse-reload')?.addEventListener('click', () => location.reload())
}

async function start() {
  await bootstrapContent()

  let App: (() => ReactElement) | null = null
  try {
    const mod = await import('./App')
    App = mod.default
    sessionStorage.removeItem(RETRY_KEY)
  } catch (err) {
    console.error('[app] 组件 chunk 加载失败', err)
    // 只自动重试一次，避免死循环
    if (!sessionStorage.getItem(RETRY_KEY)) {
      sessionStorage.setItem(RETRY_KEY, '1')
      location.reload()
      return
    }
    showLoadError()
    return
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void start()
