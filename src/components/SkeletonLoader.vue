<script setup>
const props = defineProps({
  type: {
    type: String,
    default: 'text', // text | title | avatar | image | card | list
    validator: (value) =>
      ['text', 'title', 'avatar', 'image', 'card', 'list', 'table'].includes(value)
  },
  count: { type: Number, default: 1 },
  width: { type: String, default: null },
  height: { type: String, default: null },
  circle: { type: Boolean, default: false }
})
</script>

<template>
  <div class="skeleton-wrapper">
    <!-- 文本骨架 -->
    <div
      v-if="type === 'text'"
      v-for="i in count"
      :key="i"
      class="skeleton skeleton-text"
      :style="{ width: width || (i === count ? '60%' : '100%'), height: height || '12px' }"
    ></div>

    <!-- 标题骨架 -->
    <div
      v-if="type === 'title'"
      class="skeleton skeleton-title"
      :style="{ width: width || '40%', height: height || '24px' }"
    ></div>

    <!-- 头像骨架 -->
    <div
      v-if="type === 'avatar'"
      class="skeleton skeleton-avatar"
      :class="{ circle }"
      :style="{ width: width || '48px', height: height || '48px' }"
    ></div>

    <!-- 图片骨架 -->
    <div
      v-if="type === 'image'"
      class="skeleton skeleton-image"
      :style="{ width: width || '100%', height: height || '200px' }"
    ></div>

    <!-- 卡片骨架 -->
    <div v-if="type === 'card'" class="skeleton-card">
      <div class="skeleton skeleton-image" style="width: 100%; height: 160px;"></div>
      <div class="skeleton-card-content">
        <div class="skeleton skeleton-title" style="width: 70%; height: 18px;"></div>
        <div class="skeleton skeleton-text" style="width: 100%; height: 12px; margin-top: 8px;"></div>
        <div class="skeleton skeleton-text" style="width: 80%; height: 12px; margin-top: 6px;"></div>
      </div>
    </div>

    <!-- 列表骨架 -->
    <div v-if="type === 'list'" class="skeleton-list">
      <div v-for="i in count" :key="i" class="skeleton-list-item">
        <div class="skeleton skeleton-avatar circle" style="width: 40px; height: 40px;"></div>
        <div class="skeleton-list-content">
          <div class="skeleton skeleton-title" style="width: 50%; height: 16px;"></div>
          <div class="skeleton skeleton-text" style="width: 80%; height: 12px; margin-top: 6px;"></div>
        </div>
      </div>
    </div>

    <!-- 表格骨架 -->
    <div v-if="type === 'table'" class="skeleton-table">
      <div class="skeleton-table-header">
        <div v-for="i in 4" :key="i" class="skeleton skeleton-text" style="height: 14px;"></div>
      </div>
      <div v-for="i in count" :key="i" class="skeleton-table-row">
        <div v-for="j in 4" :key="j" class="skeleton skeleton-text" style="height: 12px;"></div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.skeleton-wrapper {
  width: 100%;
}

.skeleton {
  background: linear-gradient(
    90deg,
    var(--surface) 0%,
    var(--surface-hover) 20%,
    var(--surface) 40%,
    var(--surface) 100%
  );
  background-size: 200px 100%;
  animation: skeleton-loading 1.5s infinite linear;
  border-radius: 4px;
}

@keyframes skeleton-loading {
  0% {
    background-position: -200px 0;
  }
  100% {
    background-position: calc(200px + 100%) 0;
  }
}

.skeleton-text {
  margin-bottom: 8px;
}

.skeleton-title {
  margin-bottom: 12px;
}

.skeleton-avatar {
  flex-shrink: 0;
}

.skeleton-avatar.circle,
.circle {
  border-radius: 50%;
}

.skeleton-image {
  border-radius: 8px;
}

/* 卡片骨架 */
.skeleton-card {
  border: 1px solid var(--border-light);
  border-radius: 12px;
  overflow: hidden;
  background: var(--surface);
}

.skeleton-card-content {
  padding: 16px;
}

/* 列表骨架 */
.skeleton-list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.skeleton-list-item {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 12px;
  border: 1px solid var(--border-light);
  border-radius: 10px;
  background: var(--surface);
}

.skeleton-list-content {
  flex: 1;
  min-width: 0;
}

/* 表格骨架 */
.skeleton-table {
  border: 1px solid var(--border-light);
  border-radius: 10px;
  overflow: hidden;
  background: var(--surface);
}

.skeleton-table-header {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 16px;
  padding: 16px;
  background: rgba(255, 255, 255, 0.02);
  border-bottom: 1px solid var(--border-light);
}

.skeleton-table-row {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 16px;
  padding: 16px;
  border-bottom: 1px solid var(--border-light);
}

.skeleton-table-row:last-child {
  border-bottom: none;
}

/* 尊重用户偏好 */
@media (prefers-reduced-motion: reduce) {
  .skeleton {
    animation: none;
  }
}
</style>
