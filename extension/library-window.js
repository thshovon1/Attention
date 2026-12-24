// No DOM reads per item. The row index and column number survive recycling,
// including ragged rows at the end of each day.
const density = {small:[196,12,18],regular:[240,18,22],large:[330,22,28]};
export function layoutRows(items, {width, list, size, searching, grouped}) {
  const [min,xGap,yGap] = density[size] || density.regular;
  const columns = list ? 1 : Math.max(1,Math.floor((width+xGap)/(min+xGap)));
  const cellWidth = (width+xGap)/columns - xGap;
  const cellHeight = list ? (searching ? 91 : 68) : Math.ceil(cellWidth*2/3)+52+(searching ? 37 : 0);
  const gap = list ? 2 : yGap, rows = [];
  let top = 0;
  for (let first = 0; first < items.length;) {
    const day = grouped ? items[first].day : null;
    let end = first+1;
    while (end < items.length && (!grouped || items[end].day === day)) end++;
    for (let start = first; start < end; start += columns) {
      const header = start === first && grouped ? (list ? 50 : 58) : 0;
      const length = Math.min(columns,end-start);
      for (let c = 0; c < length; c++) {
        const it = items[start+c];
        it.row = rows.length; it.col = c; it.pos = start+c;
      }
      rows.push({top,header,day,count:end-first,start,length,height:header+cellHeight});
      top += header + cellHeight + gap;
    }
    first = end;
  }
  return {rows,columns,height:top};
}

export function windowAt(rows, scroll, height, margin=340) {
  let lo=0, hi=rows.length;
  while (lo < hi) {
    const mid = (lo+hi) >>> 1, row=rows[mid];
    if (row.top+row.height < scroll-margin) lo=mid+1;
    else hi=mid;
  }
  const result = [];
  for (let i=lo; i<rows.length && rows[i].top < scroll+height+margin; i++) result.push(i);
  return result;
}
export function neighbor(items, rows, it, direction) {
  const row = rows[it.row+direction];
  return row && items[row.start+Math.min(it.col,row.length-1)];
}
