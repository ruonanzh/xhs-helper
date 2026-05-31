import { app } from 'electron'
import { createWriteStream, existsSync, mkdirSync, WriteStream } from 'fs'
import { dirname, join } from 'path'

let stream: WriteStream | null = null
let logPath = ''

export function initLogger(): string {
  const dir = join(app.getPath('userData'), 'logs')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const ts = new Date().toISOString().slice(0, 10)
  logPath = join(dir, `capture-${ts}.log`)
  stream = createWriteStream(logPath, { flags: 'a' })
  log(`=== logger started, file: ${logPath} ===`)
  return logPath
}

export function getLogPath(): string {
  return logPath
}

export function getLogDir(): string {
  return logPath ? dirname(logPath) : join(app.getPath('userData'), 'logs')
}

export function log(line: string): void {
  const entry = `[${new Date().toISOString()}] ${line}\n`
  try {
    stream?.write(entry)
  } catch {
    // 忽略写入失败
  }
  console.log(line)
}
