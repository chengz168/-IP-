<script setup>
import { ref, computed } from 'vue'

const props = defineProps({
  content: { type: String, required: true },
  placement: { type: String, default: 'top' }, // top | bottom | left | right
  delay: { type: Number, default: 300 },
  disabled: { type: Boolean, default: false },
  maxWidth: { type: String, default: '240px' }
})

const isVisible = ref(false)
let showTimer = null
let hideTimer = null

function show() {
  if (props.disabled) return

  clearTimeout(hideTimer)
  showTimer = setTimeout(() => {
    isVisible.value = true
  }, props.delay)
}

function hide() {
  clearTimeout(showTimer)
  hideTimer = setTimeout(() => {
    isVisible.value = false
  }, 100)
}

const tooltipClass = computed(() => ({
  [`placement-${props.placement}`]: true
}))
</script>

<template>
  <div
    class="tooltip-wrapper"
    @mouseenter="show"
    @mouseleave="hide"
    @focus="show"
    @blur="hide"
  >
    <slot></slot>

    <Transition name="tooltip">
      <div
        v-if="isVisible"
        class="tooltip"
        :class="tooltipClass"
        :style="{ maxWidth }"
        role="tooltip"
      >
        <div class="tooltip-content">{{ content }}</div>
        <div class="tooltip-arrow"></div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.tooltip-wrapper {
  position: relative;
  display: inline-block;
}

.tooltip {
  position: absolute;
  z-index: 999;
  background: rgba(0, 0, 0, 0.9);
  color: #ffffff;
  border-radius: 6px;
  padding: 6px 10px;
  font-size: var(--app-font-size-xs);
  line-height: 1.5;
  pointer-events: none;
  backdrop-filter: blur(8px);
}

.tooltip-content {
  position: relative;
  z-index: 1;
}

.tooltip-arrow {
  position: absolute;
  width: 8px;
  height: 8px;
  background: rgba(0, 0, 0, 0.9);
  transform: rotate(45deg);
}

/* Top placement */
.tooltip.placement-top {
  bottom: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%);
}

.tooltip.placement-top .tooltip-arrow {
  bottom: -4px;
  left: 50%;
  transform: translateX(-50%) rotate(45deg);
}

/* Bottom placement */
.tooltip.placement-bottom {
  top: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%);
}

.tooltip.placement-bottom .tooltip-arrow {
  top: -4px;
  left: 50%;
  transform: translateX(-50%) rotate(45deg);
}

/* Left placement */
.tooltip.placement-left {
  right: calc(100% + 8px);
  top: 50%;
  transform: translateY(-50%);
}

.tooltip.placement-left .tooltip-arrow {
  right: -4px;
  top: 50%;
  transform: translateY(-50%) rotate(45deg);
}

/* Right placement */
.tooltip.placement-right {
  left: calc(100% + 8px);
  top: 50%;
  transform: translateY(-50%);
}

.tooltip.placement-right .tooltip-arrow {
  left: -4px;
  top: 50%;
  transform: translateY(-50%) rotate(45deg);
}

/* 动画 */
.tooltip-enter-active,
.tooltip-leave-active {
  transition: opacity 0.2s var(--ease-out), transform 0.2s var(--ease-out);
}

.tooltip-enter-from,
.tooltip-leave-to {
  opacity: 0;
}

.tooltip.placement-top.tooltip-enter-from,
.tooltip.placement-top.tooltip-leave-to {
  transform: translateX(-50%) translateY(4px);
}

.tooltip.placement-bottom.tooltip-enter-from,
.tooltip.placement-bottom.tooltip-leave-to {
  transform: translateX(-50%) translateY(-4px);
}

.tooltip.placement-left.tooltip-enter-from,
.tooltip.placement-left.tooltip-leave-to {
  transform: translateY(-50%) translateX(4px);
}

.tooltip.placement-right.tooltip-enter-from,
.tooltip.placement-right.tooltip-leave-to {
  transform: translateY(-50%) translateX(-4px);
}

/* 尊重用户偏好 */
@media (prefers-reduced-motion: reduce) {
  .tooltip-enter-active,
  .tooltip-leave-active {
    transition-duration: 0.01ms !important;
  }
}
</style>
