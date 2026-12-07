import { cp, mkdir, readFile, rm } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const frontendDir = resolve(scriptDir, '..')
const sourceDir = resolve(frontendDir, '../../clawsherdr/dist-embed')
const targetDir = resolve(frontendDir, 'public/clawsherdr')

try {
  let html = ''
  try {
    html = await readFile(resolve(sourceDir, 'index.html'), 'utf8')
  } catch {
    // Missing embed output is expected on a clean checkout.
  }
  if (!html.includes('/clawsherdr/assets/')) {
    console.log('[sync-clawsherdr] building ClawsHerdr embed assets')
    const result = spawnSync('npm', ['run', 'build:embed'], {
      cwd: resolve(frontendDir, '../../clawsherdr'),
      stdio: 'inherit',
      shell: process.platform === 'win32',
    })
    if (result.status !== 0) {
      throw new Error('ClawsHerdr embed build failed.')
    }
  }
  await rm(targetDir, { recursive: true, force: true })
  await mkdir(dirname(targetDir), { recursive: true })
  await cp(sourceDir, targetDir, { recursive: true })
  console.log('[sync-clawsherdr] embedded ClawsHerdr assets ready')
} catch (error) {
  console.error('[sync-clawsherdr] failed to prepare embedded ClawsHerdr assets')
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
