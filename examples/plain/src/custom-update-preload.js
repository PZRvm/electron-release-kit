// 自绘更新窗口的 preload：页面只能经这里暴露的几个方法与主进程通信。
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('erkUpdate', {
  /** 页面就绪。主进程收到后才开始推状态，并补发一次当前状态，窗口开得晚也不会停在旧的阶段上。 */
  ready: () => ipcRenderer.send('erk-update:ready'),
  /** 页面每画出一个新的阶段回报一次：事件日志里能看到界面确实跟上了进度。 */
  rendered: (phase) => ipcRenderer.send('erk-update:rendered', phase),
  /** 主按钮：应答“安装”。 */
  accept: () => ipcRenderer.send('erk-update:accept'),
  /** 次按钮：应答“暂不”，下载进行中则是中止下载。 */
  cancel: () => ipcRenderer.send('erk-update:cancel'),
  /** 关闭窗口。 */
  close: () => ipcRenderer.send('erk-update:close'),
  /** 订阅主进程推来的状态，返回取消订阅的函数。 */
  onState: (listener) => {
    const handler = (_event, state) => listener(state)
    ipcRenderer.on('erk-update:state', handler)
    return () => ipcRenderer.removeListener('erk-update:state', handler)
  }
})
