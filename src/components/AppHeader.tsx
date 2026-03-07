import { Link, useLocation } from 'react-router-dom';
import { useManifold } from '../hooks/useManifold';

const navItems = [
  { path: '/', label: 'Logo Customizer' },
  { path: '/slit-generator', label: 'Slit Generator' },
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
    </header>
  );
}
