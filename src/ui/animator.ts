/**
 * 按钮气泡动画控制器（WeakMap 追踪每元素定时器）
 */

const ANIMATION_DURATION_MS = 750
const ANIMATE_CLASS = 'lt-btn--animate'

/**
 * 按钮气泡动画控制器
 * 使用 WeakMap 追踪每元素定时器，避免连点时旧定时器提前清除动画类
 */
export class ButtonAnimator {
  private static readonly timers = new WeakMap<HTMLElement, number>()

  /**
   * 触发按钮气泡动画
   */
  static animate(event: MouseEvent): void {
    const target = event.currentTarget instanceof HTMLElement
      ? event.currentTarget
      : event.target instanceof HTMLElement
        ? event.target
        : null

    if (!target)
      return

    ButtonAnimator.cancel(target)

    // 强制重绘以重新触发 CSS keyframes
    void target.offsetWidth

    target.classList.add(ANIMATE_CLASS)

    const timer = window.setTimeout(() => {
      target.classList.remove(ANIMATE_CLASS)
      ButtonAnimator.timers.delete(target)
    }, ANIMATION_DURATION_MS)

    ButtonAnimator.timers.set(target, timer)
  }

  /**
   * 取消元素上挂起的气泡动画定时器并移除动画类
   */
  static cancel(element: HTMLElement): void {
    const existingTimer = ButtonAnimator.timers.get(element)
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer)
      ButtonAnimator.timers.delete(element)
    }
    element.classList.remove(ANIMATE_CLASS)
  }
}
