<script setup>
import { ref, onMounted, onUnmounted } from 'vue'
import I from './Icon.vue'

const props = defineProps({
  items: {
    type: Array,
    required: true
    // 格式: [{ key, label, icon, variant, disabled, divider }]
  },
  align: { type: String, default: 'right' }, // left | right | center
  trigger: { type: String, default: 'click' }, // click | hover
  disabled: { type: Boolean, default: false }
})

const emit = defineEmits(['select'])

const isOpen = ref(false)
const triggerRef = ref(null)
const menuRef = ref(null)

function toggle() {
  if (props.disabled) return
  isOpen.value = !isOpen.value
}

function open() {
  if (props.disabled) return
  isOpen.value = true
}

function close() {
  isOpen.value = false
}

function handleSelect(item) {
  if (item.disabled) return
  emit('select', item.key, item)
  close()
}

function handleClickOutside(event) {
  if (
    isOpen.value &&
    triggerRef.value &&
    menuRef.value &&
    !triggerRef.value.contains(event.target) &&
    !menuRef.value.contains(event.target)
  ) {
    close()
  }
}

onMounted(() => {
  document.addEventListener('click', handleClickOutside)
})

onUnmounted(() => {
  document.removeEventListener('click', handleClickOutside)
})
</script>

<template>
  <div class="dropdown-menu-wrapper">
    <div
      ref="triggerRef"
      class="dropdown-trigger"
      @click="trigger === 'click' && toggle()"
      @mouseenter="trigger === 'hover' && open()"
      @mouseleave="trigger === 'hover' && close()"
    >
      <slot name="trigger">
        <button class="dropdown-trigger-button" :disabled="disabled">
          <I name="MoreVertical" :size="18" />
        </button>
      </slot>
    </div>

    <Transition name="dropdown">
      <div
        v-if="isOpen"
        ref="menuRef"
        class="dropdown-menu"
        :class="[`align-${align}`]"
        @mouseenter="trigger === 'hover' && open()"
        @mouseleave="trigger === 'hover' && close()"
      >
        <template v-for="(item, index) in items" :key="item.key || index">
          <div
            v-if="item.divider"
            class="dropdown-divider"
          ></div>

          <button
            v-else
            class="dropdown-item"
            :class="[item.variant, { disabled: item.disabled }]"
            :disabled="item.disabled"
            @click="handleSelect(item)"
          >
            <I v-if="item.icon" :name="item.icon" :size="16" />
            <span>{{ item.label }}</span>
            <span v-if="item.shortcut" class="dropdown-shortcut">
              {{ item.shortcut }}
            </span>
          </button>
        </template>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.dropdown-menu-wrapper {
  position: relative;
  display: inline-block;
}

.dropdown-trigger {
  display: inline-flex;
}

.dropdown-trigger-button {
  padding: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-secondary);
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.dropdown-trigger-button:hover:not(:disabled) {
  background: var(--surface-hover);
  border-color: var(--border);
  color: var(--text-primary);
}

.dropdown-trigger-button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.dropdown-menu {
  position: absolute;
  top: calc(100% + 4px);
  min-width: 180px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--shadow-lg);
  padding: 6px;
  z-index: 100;
}

.dropdown-menu.align-right {
  right: 0;
}

.dropdown-menu.align-left {
  left: 0;
}

.dropdown-menu.align-center {
  left: 50%;
  transform: translateX(-50%);
}

.dropdown-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  border: none;
  background: none;
  color: var(--text-primary);
  font-size: var(--app-font-size-meta);
  text-align: left;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.dropdown-item:hover:not(:disabled) {
  background: var(--surface-hover);
}

.dropdown-item:active:not(:disabled) {
  transform: scale(0.98);
}

.dropdown-item span:first-of-type {
  flex: 1;
  min-width: 0;
}

.dropdown-item.danger {
  color: var(--error);
}

.dropdown-item.danger:hover:not(:disabled) {
  background: var(--error-bg);
}

.dropdown-item:disabled,
.dropdown-item.disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.dropdown-shortcut {
  font-size: var(--app-font-size-xs);
  color: var(--text-muted);
  font-family: monospace;
}

.dropdown-divider {
  height: 1px;
  background: var(--border-light);
  margin: 6px 0;
}

/* 动画 */
.dropdown-enter-active,
.dropdown-leave-active {
  transition: all 0.2s var(--ease-out);
}

.dropdown-enter-from {
  opacity: 0;
  transform: translateY(-8px) scale(0.95);
}

.dropdown-leave-to {
  opacity: 0;
  transform: translateY(8px) scale(0.95);
}

.dropdown-menu.align-center.dropdown-enter-from,
.dropdown-menu.align-center.dropdown-leave-to {
  transform: translate(-50%, -8px) scale(0.95);
}
</style>
