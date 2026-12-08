<script setup>
import {ref, computed} from 'vue';
import I from './Icon.vue';

const props = defineProps({
  currentPage: {
    type: String,
    default: 'workflow'
  },
  currentView: {
    type: String,
    default: 'new'
  }
});

const emit = defineEmits(['navigate']);

// 是否折叠
const collapsed = ref(false);

// 导航项配置
const navGroups = [
  {
    id: 'creation',
    label: '创作',
    icon: 'PenTool',
    items: [
      { id: 'new', label: '新工作流', icon: 'Sparkles', page: 'workflow', view: 'new' },
      { id: 'old', label: '旧工作流', icon: 'FlaskConical', page: 'workflow', view: 'old' }
    ]
  },
  {
    id: 'resources',
    label: '资源',
    icon: 'Package',
    items: [
      { id: 'voices', label: '声音管理', icon: 'Volume2', page: 'voices' },
      { id: 'avatars', label: '形象管理', icon: 'Video', page: 'avatars' },
      { id: 'assets', label: '素材管理', icon: 'FolderOpen', page: 'assets' }
    ]
  },
  {
    id: 'management',
    label: '管理',
    icon: 'Settings',
    items: [
      { id: 'tasks', label: '任务中心', icon: 'List', page: 'tasks' },
      { id: 'accounts', label: '账号管理', icon: 'Users', page: 'accounts' },
      { id: 'settings', label: '设置', icon: 'Settings', page: 'settings' },
      { id: 'help', label: '帮助', icon: 'HelpCircle', page: 'help' }
    ]
  }
];

// 展开的分组
const expandedGroups = ref(['creation', 'resources', 'management']);

const toggleGroup = (groupId) => {
  if (collapsed.value) {
    // 折叠状态下点击，展开侧边栏
    collapsed.value = false;
  }
  const index = expandedGroups.value.indexOf(groupId);
  if (index > -1) {
    expandedGroups.value.splice(index, 1);
  } else {
    expandedGroups.value.push(groupId);
  }
};

const isGroupExpanded = (groupId) => {
  return expandedGroups.value.includes(groupId);
};

const isItemActive = (item) => {
  if (item.view) {
    return props.currentPage === item.page && props.currentView === item.view;
  }
  return props.currentPage === item.page;
};

const handleItemClick = (item) => {
  emit('navigate', item);
};

const toggleCollapse = () => {
  collapsed.value = !collapsed.value;
};
</script>

<template>
  <aside class="side-navigation" :class="{ 'side-navigation-collapsed': collapsed }">
    <!-- 折叠按钮 -->
    <button
      class="collapse-toggle"
      :title="collapsed ? '展开导航' : '收起导航'"
      @click="toggleCollapse"
    >
      <I :name="collapsed ? 'ChevronRight' : 'ChevronLeft'" :size="20" />
    </button>

    <!-- 导航内容 -->
    <nav class="nav-content">
      <div
        v-for="group in navGroups"
        :key="group.id"
        class="nav-group"
        :class="{ 'nav-group-expanded': isGroupExpanded(group.id) }"
      >
        <!-- 分组标题 -->
        <button
          class="nav-group-header"
          @click="toggleGroup(group.id)"
        >
          <div class="nav-group-icon">
            <I :name="group.icon" :size="20" />
          </div>
          <span v-if="!collapsed" class="nav-group-label">{{ group.label }}</span>
          <I
            v-if="!collapsed"
            :name="isGroupExpanded(group.id) ? 'ChevronDown' : 'ChevronRight'"
            :size="16"
            class="nav-group-chevron"
          />
        </button>

        <!-- 分组项 -->
        <transition name="nav-items">
          <div
            v-if="isGroupExpanded(group.id) || collapsed"
            class="nav-items"
          >
            <button
              v-for="item in group.items"
              :key="item.id"
              class="nav-item"
              :class="{ 'nav-item-active': isItemActive(item) }"
              :title="collapsed ? item.label : ''"
              @click="handleItemClick(item)"
            >
              <div class="nav-item-icon">
                <I :name="item.icon" :size="18" />
              </div>
              <span v-if="!collapsed" class="nav-item-label">{{ item.label }}</span>
              <div v-if="isItemActive(item)" class="nav-item-indicator" />
            </button>
          </div>
        </transition>
      </div>
    </nav>

    <!-- 底部快捷操作 -->
    <div v-if="!collapsed" class="nav-footer">
      <div class="nav-footer-item">
        <I name="Zap" :size="16" />
        <span>快捷键</span>
        <kbd>Ctrl+/</kbd>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.side-navigation {
  position: relative;
  width: var(--sidebar-width);
  height: 100%;
  background: var(--bg-elevated);
  border-right: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
  transition: width var(--transition);
  overflow: hidden;
}

.side-navigation-collapsed {
  width: var(--sidebar-collapsed);
}

.collapse-toggle {
  position: absolute;
  right: -14px;
  top: 16px;
  z-index: 10;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--bg-elevated);
  border: 1px solid var(--border-color);
  box-shadow: var(--shadow-sm);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  color: var(--text-secondary);
  transition: all var(--transition);
}

.collapse-toggle:hover {
  background: var(--bg-elevated);
  color: var(--text-primary);
  border-color: var(--border-hover);
}

.collapse-toggle:active {
  transform: scale(0.95);
}

.nav-content {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: var(--spacing-md);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.nav-group {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

.nav-group-header {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-md);
  border-radius: var(--radius-md);
  cursor: pointer;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  transition: all var(--transition-base);
  border: none;
  background: transparent;
  width: 100%;
  text-align: left;
}

.nav-group-header:hover {
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-primary);
}

.side-navigation-collapsed .nav-group-header {
  justify-content: center;
  padding: var(--spacing-sm);
}

.nav-group-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.nav-group-label {
  flex: 1;
  white-space: nowrap;
}

.nav-group-chevron {
  flex-shrink: 0;
  transition: transform var(--transition-base);
}

.nav-group-expanded .nav-group-chevron {
  transform: rotate(0deg);
}

.nav-items {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-left: var(--spacing-sm);
  overflow: hidden;
}

.side-navigation-collapsed .nav-items {
  padding-left: 0;
}

.nav-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-md);
  border-radius: var(--radius-md);
  cursor: pointer;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  transition: all var(--transition-base);
  border: none;
  background: transparent;
  width: 100%;
  text-align: left;
}

.side-navigation-collapsed .nav-item {
  justify-content: center;
  padding: var(--spacing-sm);
}

.nav-item:hover {
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-primary);
}

.nav-item-active {
  background: var(--gradient-primary);
  color: white;
  box-shadow: var(--shadow-primary);
  font-weight: var(--font-weight-medium);
}

.nav-item-active:hover {
  background: var(--gradient-primary-hover);
}

.nav-item-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.nav-item-label {
  flex: 1;
  white-space: nowrap;
}

.nav-item-indicator {
  position: absolute;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: white;
  animation: pulse 2s ease-in-out infinite;
}

.nav-footer {
  padding: var(--spacing-md);
  border-top: 1px solid var(--glass-border);
}

.nav-footer-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm);
  font-size: var(--font-size-xs);
  color: var(--text-tertiary);
}

.nav-footer-item kbd {
  margin-left: auto;
  padding: 2px 6px;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 4px;
  font-size: 10px;
  font-family: monospace;
}

/* 过渡动画 */
.nav-items-enter-active,
.nav-items-leave-active {
  transition: all var(--transition-base);
  transform-origin: top;
}

.nav-items-enter-from,
.nav-items-leave-to {
  opacity: 0;
  transform: scaleY(0.8);
  max-height: 0;
}

.nav-items-enter-to,
.nav-items-leave-from {
  opacity: 1;
  transform: scaleY(1);
  max-height: 500px;
}

/* 自定义滚动条 */
.nav-content::-webkit-scrollbar {
  width: var(--scrollbar-width);
}

.nav-content::-webkit-scrollbar-track {
  background: var(--scrollbar-track);
}

.nav-content::-webkit-scrollbar-thumb {
  background: var(--scrollbar-thumb);
  border-radius: var(--radius-sm);
}

.nav-content::-webkit-scrollbar-thumb:hover {
  background: var(--scrollbar-thumb-hover);
}

/* 响应式 */
@media (max-width: 1024px) {
  .side-navigation:not(.side-navigation-collapsed) {
    position: fixed;
    left: 0;
    top: calc(var(--titlebar-height) + var(--step-nav-height));
    bottom: 0;
    z-index: var(--z-fixed);
    box-shadow: var(--shadow-xl);
  }
}
</style>
