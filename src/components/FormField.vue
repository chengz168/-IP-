<script setup>
import { computed } from 'vue'
import I from './Icon.vue'

const props = defineProps({
  label: { type: String, required: true },
  modelValue: { type: [String, Number], default: '' },
  type: { type: String, default: 'text' },
  placeholder: { type: String, default: '' },
  error: { type: String, default: null },
  touched: { type: Boolean, default: false },
  validating: { type: Boolean, default: false },
  success: { type: Boolean, default: false },
  hint: { type: String, default: null },
  required: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  multiline: { type: Boolean, default: false },
  rows: { type: Number, default: 3 }
})

const emit = defineEmits(['update:modelValue', 'blur', 'focus'])

const hasError = computed(() => props.touched && props.error !== null)
const showSuccess = computed(() => props.touched && props.success && !props.error)

const inputClass = computed(() => ({
  error: hasError.value,
  success: showSuccess.value,
  validating: props.validating
}))

function handleInput(event) {
  emit('update:modelValue', event.target.value)
}

function handleBlur(event) {
  emit('blur', event)
}

function handleFocus(event) {
  emit('focus', event)
}
</script>

<template>
  <label class="form-field">
    <span class="form-label">
      {{ label }}
      <span v-if="required" class="required">*</span>
    </span>

    <div class="form-input-wrapper">
      <textarea
        v-if="multiline"
        :value="modelValue"
        :placeholder="placeholder"
        :disabled="disabled"
        :rows="rows"
        :class="inputClass"
        @input="handleInput"
        @blur="handleBlur"
        @focus="handleFocus"
      ></textarea>

      <input
        v-else
        :type="type"
        :value="modelValue"
        :placeholder="placeholder"
        :disabled="disabled"
        :class="inputClass"
        @input="handleInput"
        @blur="handleBlur"
        @focus="handleFocus"
      />

      <!-- 验证状态图标 -->
      <div v-if="validating || hasError || showSuccess" class="form-status-icon">
        <I v-if="validating" name="LoaderCircle" :size="16" class="spin" />
        <I v-else-if="hasError" name="AlertCircle" :size="16" class="error-icon" />
        <I v-else-if="showSuccess" name="CheckCircle2" :size="16" class="success-icon" />
      </div>
    </div>

    <!-- 错误提示 -->
    <div v-if="hasError" class="form-error">
      <I name="AlertCircle" :size="14" />
      <span>{{ error }}</span>
    </div>

    <!-- 成功提示 -->
    <div v-else-if="showSuccess" class="form-success">
      <I name="CheckCircle2" :size="14" />
      <span>验证通过</span>
    </div>

    <!-- 帮助文本 -->
    <div v-else-if="hint" class="form-hint">
      {{ hint }}
    </div>
  </label>
</template>

<style scoped>
.form-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 14px 0 0;
}

.form-label {
  display: block;
  font-size: var(--app-font-size-meta);
  color: var(--text-secondary);
  line-height: 1.7;
}

.required {
  color: var(--error);
  margin-left: 2px;
}

.form-input-wrapper {
  position: relative;
  display: flex;
  align-items: center;
}

.form-input-wrapper input,
.form-input-wrapper textarea {
  flex: 1;
  margin: 0;
  transition: all 0.2s var(--ease-out);
  padding-right: 36px; /* 为图标留出空间 */
}

.form-input-wrapper input.error,
.form-input-wrapper textarea.error {
  border-color: var(--error);
  background: var(--error-bg);
}

.form-input-wrapper input.error:focus,
.form-input-wrapper textarea.error:focus {
  box-shadow: var(--focus-ring-error);
}

.form-input-wrapper input.success,
.form-input-wrapper textarea.success {
  border-color: var(--success);
  background: var(--success-bg);
}

.form-input-wrapper input.validating,
.form-input-wrapper textarea.validating {
  border-color: var(--info);
  background: var(--info-bg);
}

.form-status-icon {
  position: absolute;
  right: 12px;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.form-status-icon .error-icon {
  color: var(--error);
}

.form-status-icon .success-icon {
  color: var(--success);
}

.form-status-icon .spin {
  color: var(--info);
  animation: spin 1s linear infinite;
}

.form-error {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--app-font-size-micro);
  color: var(--error);
  line-height: 1.6;
}

.form-success {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--app-font-size-micro);
  color: var(--success);
  line-height: 1.6;
}

.form-hint {
  font-size: var(--app-font-size-micro);
  color: var(--text-muted);
  line-height: 1.7;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* 禁用状态 */
.form-field:has(input:disabled),
.form-field:has(textarea:disabled) {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>
