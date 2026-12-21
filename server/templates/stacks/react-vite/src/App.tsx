import './App.css';

export function App() {
  return (
    <main className="app">
      <h1>{import.meta.env.VITE_APP_NAME || 'React 19.3 + Vite'}</h1>
      <p>API : {import.meta.env.VITE_API_BASE_URL || 'non configurée'}</p>
    </main>
  );
}

export default App;
