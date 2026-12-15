import { LoginForm } from "./login-form.tsx";

export default function LoginPage() {
  return (
    <main className="login">
      <h1>Portal de proyectos</h1>
      <p className="muted">Acceso solo para el propietario.</p>
      <LoginForm />
    </main>
  );
}
