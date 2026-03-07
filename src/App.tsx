import { Routes, Route } from 'react-router-dom';
import { AppHeader } from './components/AppHeader';
import { LogoCustomizerPage } from './pages/LogoCustomizerPage';
import { SlitGeneratorPage } from './pages/SlitGeneratorPage';

function App() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
      <AppHeader />
      <Routes>
        <Route path="/" element={<SlitGeneratorPage />} />
        <Route path="/logo-customizer" element={<LogoCustomizerPage />} />
      </Routes>
    </div>
  );
}

export default App;
