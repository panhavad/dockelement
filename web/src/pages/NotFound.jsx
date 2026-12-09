import { FileQuestion, ArrowLeft } from 'lucide-preact';
import { Link } from '../router.jsx';
import { Empty } from '../components/ui.jsx';

export function NotFound({ standalone }) {
  const body = (
    <div class="card" style={{ maxWidth: 520, margin: '40px auto' }}>
      <Empty icon={FileQuestion} title="Page not found">
        The page you are looking for does not exist or you do not have access to it.
        <div style={{ marginTop: 12 }}>
          <Link href={standalone ? '/' : '/app'} class="btn btn-soft">
            <ArrowLeft size={15} /> Go back
          </Link>
        </div>
      </Empty>
    </div>
  );
  return standalone ? <div class="auth-page">{body}</div> : <div class="page">{body}</div>;
}
