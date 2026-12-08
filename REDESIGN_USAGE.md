# 超级IP智能体 - 重设计使用说明

## 🎨 设计概览

本次重设计采用**渐变活泼风格**，使用**混合导航**（上方步骤条 + 左侧功能模块），保留所有现有功能的同时优化信息密度和交互体验。

## 📁 新增文件清单

### 核心样式系统
- `src/redesign-variables.css` - 设计变量系统（颜色、间距、字体等）
- `src/redesign-animations.css` - 动画系统（过渡、关键帧、工具类）
- `src/redesign-layout.css` - 布局系统（三列式、响应式）

### 核心组件
- `src/components/StepNavigation.vue` - 步骤导航条
- `src/components/SideNavigation.vue` - 左侧功能导航
- `src/components/GlassCard.vue` - 玻璃拟态卡片
- `src/components/GradientButton.vue` - 渐变按钮

### 主应用
- `src/AppRedesigned.vue` - 重设计的主应用组件

### 文档
- `REDESIGN_PLAN.md` - 完整设计方案
- `REDESIGN_USAGE.md` - 本使用说明

## 🚀 如何启用重设计

### 方式一：直接替换（推荐用于全面切换）

```bash
# 1. 备份原 App.vue
mv src/App.vue src/App.vue.backup

# 2. 使用重设计版本
cp src/AppRedesigned.vue src/App.vue

# 3. 更新 main.js，确保导入新样式
# 在 main.js 顶部添加:
# import './redesign-variables.css';
# import './redesign-animations.css';
# import './redesign-layout.css';
```

### 方式二：渐进式集成（推荐用于逐步迁移）

在现有 `App.vue` 中逐步引入新组件：

```vue
<script setup>
// 1. 导入新组件
import StepNavigation from './components/StepNavigation.vue';
import SideNavigation from './components/SideNavigation.vue';
import GlassCard from './components/GlassCard.vue';
import GradientButton from './components/GradientButton.vue';
</script>

<template>
  <div class="app">
    <!-- 2. 添加步骤导航 -->
    <StepNavigation
      v-if="page === 'workflow'"
      :current-step="activeStep"
      :steps="steps"
      @navigate="goStep"
    />

    <!-- 3. 使用新组件替换原有元素 -->
    <GlassCard variant="primary" padding="lg">
      <h2>内容</h2>
      <GradientButton variant="accent" @click="handleAction">
        执行操作
      </GradientButton>
    </GlassCard>
  </div>
</template>

<style>
/* 4. 导入新样式 */
@import './redesign-variables.css';
@import './redesign-animations.css';
@import './redesign-layout.css';
</style>
```

## 🎯 核心组件使用指南

### 1. StepNavigation - 步骤导航

用于显示7步工作流程的横向导航条。

```vue
<StepNavigation
  :current-step="currentStep"
  :steps="steps"
  @navigate="handleStepNavigate"
/>
```

**Props:**
- `currentStep` (Number): 当前激活的步骤索引 (0-6)
- `steps` (Array): 步骤配置数组，每项包含 `{id, name, icon}`

**Events:**
- `navigate`: 点击步骤时触发，参数为步骤索引

**特性:**
- 自动根据 draft 状态显示完成/进行中/待开始
- 显示整体进度条
- 支持点击跳转（已完成的步骤）
- 响应式设计，小屏幕隐藏文字

### 2. SideNavigation - 左侧导航

分组的功能导航菜单。

```vue
<SideNavigation
  :current-page="page"
  :current-view="view"
  @navigate="handleNavigate"
/>
```

**Props:**
- `currentPage` (String): 当前页面标识
- `currentView` (String): 当前视图标识（用于区分新/旧工作流）

**Events:**
- `navigate`: 点击导航项时触发，参数为 `{page, view?, id}`

**特性:**
- 可折叠/展开
- 分组管理（创作、资源、管理）
- 活动项渐变高亮
- 支持快捷键提示

### 3. GlassCard - 玻璃拟态卡片

具有玻璃拟态效果的容器组件。

```vue
<GlassCard
  variant="primary"
  padding="lg"
  hover
  clickable
  @click="handleClick"
>
  <h3>卡片标题</h3>
  <p>卡片内容</p>
</GlassCard>
```

**Props:**
- `variant` (String): 颜色变体 - `default`, `primary`, `accent`, `success`, `warning`, `danger`, `info`
- `padding` (String): 内边距 - `none`, `sm`, `md`, `lg`, `xl`
- `hover` (Boolean): 启用悬停效果
- `clickable` (Boolean): 显示为可点击

**特性:**
- 半透明背景 + 模糊效果
- 彩色渐变边框
- 悬停抬升动画
- 多种颜色主题

### 4. GradientButton - 渐变按钮

具有渐变背景和动画效果的按钮。

```vue
<GradientButton
  variant="primary"
  size="md"
  icon="Plus"
  :loading="isLoading"
  :disabled="isDisabled"
  @click="handleClick"
>
  创建任务
</GradientButton>
```

**Props:**
- `variant` (String): 颜色变体 - `primary`, `accent`, `success`, `warning`, `danger`, `ghost`
- `size` (String): 尺寸 - `sm`, `md`, `lg`
- `icon` (String): 图标名称（lucide 图标）
- `iconRight` (Boolean): 图标放在右侧
- `loading` (Boolean): 显示加载状态
- `disabled` (Boolean): 禁用状态
- `fullWidth` (Boolean): 占满宽度

**特性:**
- 渐变背景 + 光晕效果
- 悬停抬升动画
- 加载旋转图标
- 波纹点击效果

## 🎨 设计系统变量

### 主要颜色变量

```css
/* 渐变 */
--gradient-primary: 紫蓝渐变
--gradient-accent: 粉红渐变
--gradient-success: 蓝绿渐变
--gradient-warning: 橙黄渐变
--gradient-danger: 红粉渐变

/* 玻璃拟态 */
--glass-bg: 半透明背景
--glass-border: 半透明边框
--glass-blur: 模糊半径

/* 阴影 */
--shadow-sm/md/lg/xl: 多级阴影
--shadow-primary/accent/success: 彩色阴影
```

### 间距系统

```css
--spacing-xs: 4px
--spacing-sm: 8px
--spacing-md: 16px
--spacing-lg: 24px
--spacing-xl: 32px
--spacing-2xl: 48px
```

### 圆角系统

```css
--radius-sm: 8px
--radius-md: 12px
--radius-lg: 16px
--radius-xl: 24px
--radius-full: 9999px
```

## 🎬 动画使用

### 工具类

```html
<!-- 淡入 -->
<div class="animate-fade-in">内容</div>

<!-- 滑入 -->
<div class="animate-slide-in-up">内容</div>

<!-- 缩放 -->
<div class="animate-scale-in">内容</div>

<!-- 旋转 -->
<div class="animate-spin">加载图标</div>

<!-- 脉冲 -->
<div class="animate-pulse">闪烁内容</div>

<!-- 光晕 -->
<div class="animate-glow">发光元素</div>
```

### Hover 效果

```html
<!-- 抬升 -->
<button class="hover-lift">按钮</button>

<!-- 缩放 -->
<img class="hover-scale" src="..." />

<!-- 增亮 -->
<div class="hover-brighten">卡片</div>

<!-- 光晕 -->
<div class="hover-glow">发光卡片</div>
```

### Vue 过渡

```vue
<transition name="fade">
  <div v-if="show">淡入淡出</div>
</transition>

<transition name="slide-up">
  <div v-if="show">滑入滑出</div>
</transition>

<transition name="scale">
  <div v-if="show">缩放</div>
</transition>
```

## 📐 布局系统

### 三列布局

```vue
<div class="three-column-layout">
  <!-- 主内容区 -->
  <div class="main-content-column">
    <GlassCard>主要内容</GlassCard>
  </div>

  <!-- 右侧面板 -->
  <div class="side-panel-column">
    <GlassCard>属性面板</GlassCard>
    <GlassCard>预览面板</GlassCard>
  </div>
</div>
```

### 页面结构

```vue
<div class="page-header">
  <div>
    <h1 class="page-title">页面标题</h1>
    <p class="page-subtitle">页面描述</p>
  </div>
  <div class="page-actions">
    <GradientButton variant="primary">主要操作</GradientButton>
  </div>
</div>

<div class="section">
  <div class="section-header">
    <div>
      <h2 class="section-title">节标题</h2>
      <p class="section-description">节描述</p>
    </div>
    <div class="section-actions">
      <button>操作</button>
    </div>
  </div>
  <div class="section-content">
    <!-- 节内容 -->
  </div>
</div>
```

### 卡片网格

```vue
<div class="card-container card-container-cols-3">
  <GlassCard v-for="item in items" :key="item.id">
    {{ item.name }}
  </GlassCard>
</div>
```

**可选列数:** `card-container-cols-2`, `card-container-cols-3`, `card-container-cols-4`

### 表单布局

```vue
<div class="form-group">
  <label class="form-label form-label-required">字段名称</label>
  <input type="text" />
  <span class="form-hint">提示信息</span>
  <span class="form-error">错误信息</span>
</div>

<div class="form-row">
  <div class="form-group">...</div>
  <div class="form-group">...</div>
</div>
```

## 🎯 响应式断点

- **1400px**: 收窄右侧面板，4列网格变3列
- **1200px**: 隐藏右侧面板，3列网格变2列
- **1024px**: 减小间距，2列网格变单列
- **768px**: 隐藏部分标题栏元素

## 🔧 自定义主题

在 `redesign-variables.css` 中修改变量：

```css
:root {
  /* 自定义主渐变 */
  --gradient-primary: linear-gradient(135deg, #YOUR_COLOR_1, #YOUR_COLOR_2);

  /* 自定义玻璃效果 */
  --glass-bg: rgba(255, 255, 255, 0.1);
  --glass-blur: 24px;

  /* 自定义间距 */
  --spacing-md: 20px;
}
```

## ⚡ 性能建议

1. **GPU 加速**: 对频繁动画的元素添加 `gpu-accelerated` 类
2. **Will-change**: 对即将动画的元素添加 `will-change-transform` 或 `will-change-opacity`
3. **减少重绘**: 使用 `transform` 和 `opacity` 而非 `top/left` 和 `display`
4. **尊重用户偏好**: 系统已配置 `prefers-reduced-motion`，会自动禁用动画

## 🐛 故障排除

### 样式不生效

确保在 `main.js` 中按顺序导入：

```javascript
import './redesign-variables.css';
import './redesign-animations.css';
import './redesign-layout.css';
// 然后是其他样式
```

### 组件图标不显示

确保已导入 `Icon.vue` 组件，图标名称来自 lucide 图标库。

### 玻璃效果不明显

检查背景是否有内容，玻璃拟态需要背后有内容才能显示模糊效果。

### 动画卡顿

1. 检查是否有过多同时动画
2. 为动画元素添加 `will-change` 属性
3. 使用 `gpu-accelerated` 类

## 📝 下一步计划

根据 `REDESIGN_PLAN.md`，后续将实施：

**第二阶段**（核心页面）:
- 重设计学习对标页面
- 重设计改写文案页面
- 重设计声音生成页面
- 重设计视频生成页面

**第三阶段**（高级功能）:
- 重设计网感剪辑页面
- 重设计标题封面页面
- 重设计一键发布页面
- 重设计资源管理页面

**第四阶段**（优化完善）:
- 细化动画和过渡
- 完善响应式适配
- 无障碍优化
- 性能优化

## 📧 反馈与改进

如发现问题或有改进建议，请记录在项目文档中。

---

**设计版本**: v1.0.0\
**最后更新**: 2026-11-27
