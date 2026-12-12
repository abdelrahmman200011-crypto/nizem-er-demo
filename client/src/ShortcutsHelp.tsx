import { Modal } from './ui';
import { Kbd, SHORTCUTS_HELP } from './shortcuts';

export default function ShortcutsHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="⌨ اختصارات لوحة المفاتيح" size="md">
      <p className="text-sm text-gray-600 mb-3">
        كل اختصار له زر على الشاشة يؤدي نفس الوظيفة بالماوس. الاختصارات تعمل والكيبورد على العربي أو الإنجليزي، ولا تحتاج زر Fn.
      </p>
      <table className="tbl">
        <thead>
          <tr>
            <th>المفاتيح</th>
            <th>الوظيفة</th>
            <th>أين</th>
          </tr>
        </thead>
        <tbody>
          {SHORTCUTS_HELP.map((s) => (
            <tr key={s.keys}>
              <td className="whitespace-nowrap">
                <Kbd>{s.keys}</Kbd>
              </td>
              <td>{s.label}</td>
              <td className="text-xs text-gray-500">{s.where}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}
