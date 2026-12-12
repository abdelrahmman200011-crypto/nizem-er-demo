// لو أي شاشة وقعت بسبب خطأ، بدل الشاشة البيضا يظهر تنبيه وزرار يرجّع الشاشة — وباقي البرنامج يفضل شغال.
import { Component, ReactNode } from 'react';

type Props = { children: ReactNode; full?: boolean };
type State = { err: Error | null };

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { err: null };
  static getDerivedStateFromError(err: Error): State {
    return { err };
  }
  componentDidCatch(err: Error) {
    console.error('screen crashed:', err);
  }
  render() {
    const { err } = this.state;
    if (!err) return this.props.children;
    return (
      <div className={this.props.full ? 'min-h-screen flex items-center justify-center p-6 bg-gray-50' : 'p-2'} dir="rtl">
        <div className="max-w-lg mx-auto bg-white border-2 border-orange-200 rounded-2xl p-8 text-center shadow-sm" data-crash>
          <div className="text-5xl mb-3">😕</div>
          <h2 className="text-xl font-extrabold text-orange-800">حصلت مشكلة في الشاشة دي</h2>
          <p className="text-gray-600 mt-2">بياناتك سليمة ومفيش حاجة اتمسحت. اضغط «رجّع الشاشة»، ولو المشكلة اتكررت صوّرها وابعتها.</p>
          <p className="text-xs text-gray-400 mt-2 num" dir="ltr">{String(err.message || err).slice(0, 160)}</p>
          <div className="flex gap-2 justify-center mt-5">
            <button onClick={() => this.setState({ err: null })} className="h-11 px-5 rounded-xl bg-brand-600 text-white font-bold cursor-pointer">🔄 رجّع الشاشة</button>
            <button onClick={() => window.location.reload()} className="h-11 px-5 rounded-xl border border-gray-300 font-bold cursor-pointer">إعادة تحميل البرنامج</button>
          </div>
        </div>
      </div>
    );
  }
}
