/**
 * 应用版本唯一来源（Q1 裁决 §3.1）。
 *
 * 埋点 `app_version`、报告导出与页脚一律读这里，禁止各处硬编码；
 * 包版本见 package.json，二者由 tests/ui/decisions-m1.test.ts 锁定一致。
 */
export const APP_VERSION = '0.2.0'
