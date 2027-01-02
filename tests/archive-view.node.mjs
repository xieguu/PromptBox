import test from 'node:test';
import assert from 'node:assert/strict';
import {className, safeRow, selectRows, stateLabel, isText, stageLabel} from '../public/archive/model.mjs';
const mk=(type,code='01000001',id='1'.repeat(32))=>({file_id:id,archive_no:code,classification:{title:'月下花园',summary:'不执行上传正文',prompt_type:type},created:'2026-09-12T09:00:00Z',original_name:'规则.MD',code:'ARCHIVE_PARTIAL'});
test('保留字符串编号、区分角色/流程/绘图，部分完成不叫成功',()=>{
  assert.equal(safeRow(mk('role')).archive_no,'01000001');
  assert.deepEqual(['role','workflow','visual'].map(className),['角色','流程','绘图']);
  assert.equal(stateLabel('ARCHIVE_PARTIAL'),'部分完成');assert.equal(stageLabel('skipped'),'已跳过');
  assert.equal(isText(safeRow(mk('role'))),true);
  assert.equal(isText(safeRow({...mk('visual'),original_name:'封面.png'})),false);
});
test('不信任记录 ID 或任意路径，未知类型可显示',()=>{
  assert.equal(safeRow({...mk('role'),file_id:'../outside'}),null);
  assert.equal(safeRow(null),null);
  assert.equal(className('something-else'),'待识别');
});
test('按真实分类和文字筛选，清空恢复；两个相同标题的条目不合并',()=>{
  const rows=[safeRow(mk('role')),safeRow(mk('workflow','01000002','2'.repeat(32)))];
  assert.equal(selectRows(rows,'workflow','月下').length,1);
  assert.equal(selectRows(rows,'','01000001')[0].file_id,'1'.repeat(32));
  assert.equal(selectRows(rows,'','').length,2);
});
