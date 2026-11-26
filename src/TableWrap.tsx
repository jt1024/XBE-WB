import { CSSProperties, ReactNode } from 'react'

/**
 * 表格横向滚动容器。
 *
 * 窄屏（手机）下表格如果直接 `width: 100%`，多列内容会被压成竖排——例如词条表里
 * 一个例句被逐字折行，完全不可读。这里给表格套一层可横向滚动的容器：
 * · 普通表格：保持 width:100%，列少时正常换行；
 * · wide 表格（列多 / 有长文本）：保持最小宽度，窄屏下左右滑动查看。
 */
export default function TableWrap({
  children,
  style,
  wide,
}: {
  children: ReactNode
  style?: CSSProperties
  wide?: boolean
}) {
  return (
    <div className={wide ? 'table-wrap wide' : 'table-wrap'} style={style}>
      <table>{children}</table>
    </div>
  )
}
