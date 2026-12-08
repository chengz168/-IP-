/**
 * 设计版本切换脚本
 * 用于在原版UI和重设计UI之间切换
 *
 * 使用方法:
 *   node scripts/switch-design.js redesign  // 切换到重设计版本
 *   node scripts/switch-design.js original  // 切换回原版
 */

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const target = args[0];

const srcDir = path.join(__dirname, '..', 'src');
const mainJsPath = path.join(srcDir, 'main.js');
const mainOriginalPath = path.join(srcDir, 'main-original.js');
const mainRedesignedPath = path.join(srcDir, 'main-redesigned.js');

function backupOriginal() {
  if (!fs.existsSync(mainOriginalPath)) {
    console.log('📦 备份原版 main.js...');
    fs.copyFileSync(mainJsPath, mainOriginalPath);
    console.log('✅ 原版已备份到 main-original.js');
  }
}

function switchToRedesign() {
  backupOriginal();

  if (!fs.existsSync(mainRedesignedPath)) {
    console.error('❌ 错误: main-redesigned.js 不存在');
    console.error('   请确保已创建重设计版本的文件');
    process.exit(1);
  }

  console.log('🎨 切换到重设计版本...');
  fs.copyFileSync(mainRedesignedPath, mainJsPath);
  console.log('✅ 已切换到重设计UI');
  console.log('');
  console.log('重新启动应用以查看变化:');
  console.log('  npm run dev    # 开发模式');
  console.log('  npm run build  # 构建生产版本');
  console.log('');
  console.log('如需切换回原版:');
  console.log('  node scripts/switch-design.js original');
}

function switchToOriginal() {
  if (!fs.existsSync(mainOriginalPath)) {
    console.error('❌ 错误: 未找到原版备份 (main-original.js)');
    console.error('   原版可能未被修改，或备份文件已丢失');
    process.exit(1);
  }

  console.log('🔄 切换回原版...');
  fs.copyFileSync(mainOriginalPath, mainJsPath);
  console.log('✅ 已切换回原版UI');
  console.log('');
  console.log('重新启动应用以查看变化:');
  console.log('  npm run dev    # 开发模式');
  console.log('  npm run build  # 构建生产版本');
}

function showUsage() {
  console.log('设计版本切换工具');
  console.log('');
  console.log('使用方法:');
  console.log('  node scripts/switch-design.js redesign   # 切换到重设计版本');
  console.log('  node scripts/switch-design.js original   # 切换回原版');
  console.log('');
  console.log('当前状态:');
  console.log('  原版备份:', fs.existsSync(mainOriginalPath) ? '✅ 存在' : '❌ 不存在');
  console.log('  重设计版本:', fs.existsSync(mainRedesignedPath) ? '✅ 存在' : '❌ 不存在');
}

// 主逻辑
if (!target) {
  showUsage();
  process.exit(0);
}

switch (target.toLowerCase()) {
  case 'redesign':
  case 'new':
  case 'r':
    switchToRedesign();
    break;

  case 'original':
  case 'old':
  case 'o':
    switchToOriginal();
    break;

  default:
    console.error('❌ 未知的目标:', target);
    console.error('');
    showUsage();
    process.exit(1);
}
