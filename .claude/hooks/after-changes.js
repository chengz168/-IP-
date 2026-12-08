/**
 * Claude Code Hook - 代码变更后自动打包
 * 当 Claude 完成代码修改后，自动执行构建和更新
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// 项目根目录
const projectRoot = path.resolve(__dirname, '../..');

// 需要触发打包的文件模式
const triggerPatterns = [
  /\.vue$/,
  /\.js$/,
  /\.css$/,
  /\.ts$/,
  /\.jsx$/,
  /\.tsx$/,
];

// 排除的目录
const excludePatterns = [
  /node_modules/,
  /dist/,
  /\.git/,
  /evidence/,
  /workspaces/,
  /outputs/,
];

/**
 * 检查文件是否需要触发构建
 */
function shouldTriggerBuild(changedFiles) {
  if (!changedFiles || changedFiles.length === 0) {
    return false;
  }

  return changedFiles.some(file => {
    // 排除特定目录
    if (excludePatterns.some(pattern => pattern.test(file))) {
      return false;
    }

    // 检查是否匹配需要构建的文件类型
    return triggerPatterns.some(pattern => pattern.test(file));
  });
}

/**
 * 执行构建命令
 */
function runBuild() {
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('🔨 检测到代码变更，开始自动打包...');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  const startTime = Date.now();

  try {
    // 执行构建
    console.log('📦 执行 npm run build...\n');
    execSync('npm run build', {
      cwd: projectRoot,
      stdio: 'inherit',
      encoding: 'utf-8'
    });

    const duration = ((Date.now() - startTime) / 1000).toFixed(2);

    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`✅ 打包完成！用时 ${duration} 秒`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('\n💡 提示：运行 npm start 或使用快捷启动脚本查看更新\n');

    // 记录构建日志
    logBuild(true, duration);

    return true;
  } catch (error) {
    console.error('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.error('❌ 打包失败：', error.message);
    console.error('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

    logBuild(false, 0, error.message);

    return false;
  }
}

/**
 * 记录构建日志
 */
function logBuild(success, duration, error = null) {
  const logFile = path.join(projectRoot, '.planning', 'build-log.txt');
  const logDir = path.dirname(logFile);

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
 * 主函数
 */
function main() {
  // 从环境变量获取变更的文件列表
  const changedFilesEnv = process.env.CHANGED_FILES || process.env.FILES_CHANGED || '';
  const changedFiles = changedFilesEnv.split(',').filter(f => f.trim());

  // 如果没有文件信息，检查 git status
  let filesToCheck = changedFiles;
  if (filesToCheck.length === 0) {
    try {
      const gitStatus = execSync('git status --porcelain', {
        cwd: projectRoot,
        encoding: 'utf-8'
      });

      filesToCheck = gitStatus
        .split('\n')
        .filter(line => line.trim())
        .map(line => line.substring(3).trim());
    } catch (error) {
      // Git 命令失败，不影响后续流程
    }
  }

  console.log('\n🔍 检查变更文件...');
  if (filesToCheck.length > 0) {
    console.log(`   发现 ${filesToCheck.length} 个变更文件`);
  }

  // 检查是否需要构建
  if (shouldTriggerBuild(filesToCheck)) {
    runBuild();
  } else {
    console.log('   无需重新打包（文档或配置变更）\n');
  }
}

// 执行主函数
if (require.main === module) {
  main();
}

module.exports = { shouldTriggerBuild, runBuild };
