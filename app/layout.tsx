import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Portal de proyectos",
  description: "Portal de proyectos de la fábrica de software",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
