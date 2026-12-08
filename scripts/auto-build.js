/**
 * 智能自动构建脚本
 *
 * 功能：
 * 1. 检测代码变更
 * 2. 自动执行构建
 * 3. 记录构建日志
 * 4. 可选：自动启动应用
 *
 * 使用方法：
 *   node scripts/auto-build.js           # 仅构建
 *   node scripts/auto-build.js --start   # 构建并启动
 *   node scripts/auto-build.js --force   # 强制构建
 */

const { execFileSync, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const args = process.argv.slice(2);

// 解析参数
const shouldStart = args.includes('--start') || args.includes('-s');
const shouldForce = args.includes('--force') || args.includes('-f');
const verbose = args.includes('--verbose') || args.includes('-v');

// 颜色输出
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
};

function log(message, color = 'reset') {
  console.log(`${colors[color]}${message}${colors.reset}`);
}

function logSection(title) {
  console.log('\n' + '━'.repeat(60));
  log(`  ${title}`, 'bright');
  console.log('━'.repeat(60) + '\n');
}

/**
 * 检查是否有未构建的变更
 */
function hasUnbuiltChanges() {
  const srcDir = path.join(projectRoot, 'src');
  const distDir = path.join(projectRoot, 'dist');

  // 如果 dist 不存在，需要构建
  if (!fs.existsSync(distDir)) {
    return true;
  }

  // 获取 dist 的修改时间
  const distStats = fs.statSync(distDir);
  const distTime = distStats.mtimeMs;

  // 检查 src 目录中的文件
  function checkDir(dir) {
    const files = fs.readdirSync(dir);
    for (const file of files) {
      const filePath = path.join(dir, file);
      const stats = fs.statSync(filePath);

      if (stats.isDirectory()) {
        if (checkDir(filePath)) return true;
      } else if (stats.isFile()) {
        // 检查源文件是否比 dist 更新
        if (stats.mtimeMs > distTime) {
          if (verbose) {
            log(`  变更文件: ${path.relative(projectRoot, filePath)}`, 'yellow');
          }
          return true;
        }
      }
    }
    return false;
  }

  return checkDir(srcDir);
}

/**
 * 执行构建
 */
function build() {
  logSection('🔨 开始构建');

  const startTime = Date.now();

  try {
    // 显示构建信息
    log('📦 执行构建命令: npm run build', 'cyan');
    console.log();

    // 执行构建
    execSync('npm run build', {
      cwd: projectRoot,
      stdio: 'inherit'
    });

    const duration = ((Date.now() - startTime) / 1000).toFixed(2);

    console.log();
    logSection('✅ 构建成功');
    log(`⏱️  用时: ${duration} 秒`, 'green');
    log(`📁 输出: ${path.join('dist', '')}`, 'green');

    // 记录构建日志
    recordBuildLog(true, duration);

    return { success: true, duration };
  } catch (error) {
    console.log();
    logSection('❌ 构建失败');
    log(`错误信息: ${error.message}`, 'red');

    // 记录构建日志
    recordBuildLog(false, 0, error.message);

    return { success: false, error: error.message };
  }
}

/**
 * 启动应用
 */
function startApp() {
  logSection('🚀 启动应用');

  try {
    // 复用桌面快捷方式的入口和配置目录，已有工作台由启动器唤起。
    const output = execFileSync(process.execPath, [path.join(__dirname, 'launch-local-workspace.cjs')], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      windowsHide: true
    });
    const result = JSON.parse(output);
    if (result.existingInstance) {
      log('已检测到本地工作台正在运行。保存当前工作后，正常关闭并重新打开即可载入新构建。', 'yellow');
    } else {
      log('已发起本地工作台启动，正在打开日常工作区。', 'green');
    }
    return true;
  } catch (error) {
    log(`❌ 启动失败: ${error.message}`, 'red');
    return false;
  }
}

/**
 * 记录构建日志
 */
function recordBuildLog(success, duration, error = null) {
  const logDir = path.join(projectRoot, '.planning');
  const logFile = path.join(logDir, 'build-log.txt');

  // 确保目录存在
  if (!fs.existsSync(logDir)) {
    fs.mkdirSync(logDir, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 19);
  const status = success ? '✅ 成功' : '❌ 失败';
  const durationText = success ? `用时 ${duration}秒` : '';
  const errorText = error ? `\n   错误: ${error}` : '';

  const logEntry = `[${timestamp}] ${status} ${durationText}${errorText}\n`;

  fs.appendFileSync(logFile, logEntry, 'utf-8');
}

/**
 * 显示使用说明
 */
function showUsage() {
  console.log(`
智能自动构建工具

用法:
  node scripts/auto-build.js [选项]

选项:
  --start, -s      构建完成后自动启动应用
  --force, -f      强制构建（即使没有变更）
  --verbose, -v    显示详细信息
  --help, -h       显示此帮助信息

示例:
  node scripts/auto-build.js              # 仅构建（如有变更）
  node scripts/auto-build.js --start      # 构建并启动
  node scripts/auto-build.js --force -s   # 强制构建并启动
`);
}

/**
 * 主函数
 */
function main() {
  // 显示帮助
  if (args.includes('--help') || args.includes('-h')) {
    showUsage();
    return;
  }

  logSection('🎯 超级IP智能体 - 自动构建工具');

  // 检查是否需要构建
  if (!shouldForce) {
    log('🔍 检查是否有未构建的变更...', 'cyan');

    if (!hasUnbuiltChanges()) {
      log('✅ 代码没有变更，无需重新构建', 'green');
      log('💡 使用 --force 参数强制构建', 'yellow');

      if (shouldStart) {
        console.log();
        if (!startApp()) process.exitCode = 1;
      }

      return;
    }

    log('📝 检测到代码变更', 'yellow');
  } else {
    log('⚡ 强制构建模式', 'yellow');
  }

  // 执行构建
  const result = build();

  // 如果构建成功且需要启动应用
  if (result.success && shouldStart) {
    console.log();
    if (!startApp()) process.exitCode = 1;
  }

  // 显示总结
  console.log();
  logSection('📊 构建总结');
  if (result.success) {
    log(`✅ 构建成功`, 'green');
    log(`⏱️  用时: ${result.duration} 秒`, 'green');
    if (!shouldStart) {
      log('💡 双击“启动本地工作台.cmd”打开日常工作区', 'cyan');
    }
  } else {
    process.exitCode = 1;
    log(`❌ 构建失败`, 'red');
    log(`📝 查看上方错误信息`, 'red');
  }
  console.log();
}

// 执行主函数
if (require.main === module) {
  main();
}

module.exports = { build, startApp, hasUnbuiltChanges };
