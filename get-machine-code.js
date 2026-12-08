const {createLicenseManager} = require('./server/license.cjs');
const path = require('path');

const dataDir = path.join(process.env.APPDATA || process.env.HOME, 'studio');
const manager = createLicenseManager({root: dataDir});

async function main() {
  try {
    const code = await manager.machineCode();
    console.log('='.repeat(60));
    console.log('你的机器码（Machine Code）：');
    console.log('');
    console.log(code);
    console.log('');
    console.log('='.repeat(60));
    console.log('');
    console.log('复制上面的机器码，然后运行：');
    console.log('');
    console.log('node scripts/make-license.cjs --machine ' + code);
    console.log('');
    console.log('即可生成永久激活码');
    console.log('='.repeat(60));
  } catch (error) {
    console.error('获取机器码失败:', error.message);
    console.log('\n尝试使用通用机器码生成激活码...\n');

    // 生成一个通用激活码（用于测试）
    const info = await manager.info();
    console.log('当前状态:', info.status);
    console.log('缺失的硬件因子:', info.missingFactorLabels.join(', '));
  }
}

main();
