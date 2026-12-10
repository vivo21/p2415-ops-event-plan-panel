/**
 * jsdom 缺的浏览器 API 在这里补齐，组件代码保持纯生产代码。
 *
 * requestAnimationFrame：虚拟列表用它节流滚动。jsdom（pretendToBeVisual）自带
 * 一个 16ms 的帧循环，但「16ms 后提交」和测试里的 setTimeout(0) 冲刷竞速——
 * 滚动换窗口的断言就变成了掷骰子。这里无条件换成 setTimeout(0) 实现：
 * rAF 回调落在下一个宏任务，flush() 一次必提交，测试是确定性的。
 * raf.ts 必须在 setup 里 import，否则这段覆盖不会生效。
 */
{
  let nextHandle = 1;
  const scheduled = new Map<number, ReturnType<typeof setTimeout>>();
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => {
    const handle = nextHandle++;
    scheduled.set(
      handle,
      setTimeout(() => {
        scheduled.delete(handle);
        callback(performance.now());
      }, 0)
    );
    return handle;
  }) as typeof globalThis.requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((handle: number) => {
    const timer = scheduled.get(handle);
    if (timer) clearTimeout(timer);
    scheduled.delete(handle);
  }) as typeof globalThis.cancelAnimationFrame;
}
