import { Link, useLocation } from 'react-router-dom';
import { useManifold } from '../hooks/useManifold';

const navItems = [
  { path: '/', label: 'Slit Generator' },
  { path: '/logo-customizer', label: 'Logo Customizer' },
];

export function AppHeader() {
  const { loading: manifoldLoading, error: manifoldError } = useManifold();
  const location = useLocation();

  return (
    <header
      style={{
        padding: '12px 20px',
        backgroundColor: '#1a1a2e',
        color: '#fff',
        display: 'flex',
        alignItems: 'center',
        gap: '16px',
      }}
    >
      <h1 style={{ margin: 0, fontSize: '20px', fontWeight: 600 }}>Melpri</h1>
      <nav style={{ display: 'flex', gap: '4px' }}>
        {navItems.map((item) => {
          const isActive = location.pathname === item.path;
          return (
            <Link
              key={item.path}
              to={item.path}
              style={{
                padding: '4px 12px',
                fontSize: '13px',
                borderRadius: '4px',
                textDecoration: 'none',
                color: isActive ? '#fff' : 'rgba(255,255,255,0.6)',
                backgroundColor: isActive ? 'rgba(255,255,255,0.15)' : 'transparent',
                fontWeight: isActive ? 600 : 400,
              }}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
      <div style={{ flex: 1 }} />
      {manifoldLoading && (
        <span style={{ fontSize: '12px', color: '#ffd700' }}>Loading WASM...</span>
      )}
      {manifoldError && (
        <span style={{ fontSize: '12px', color: '#ff4444' }}>WASM Error: {manifoldError}</span>
      )}
      <a
        href="https://github.com/toyoshi/melpri"
        target="_blank"
        rel="noopener noreferrer"
        style={{ color: 'rgba(255,255,255,0.6)', fontSize: '13px', textDecoration: 'none' }}
        title="View on GitHub"
      >
        <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor">
          <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
        </svg>
      </a>
    </header>
  );
}
