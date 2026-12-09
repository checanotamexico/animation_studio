import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI Animation Studio",
  description:
    "Plataforma de coordinación de producción audiovisual asistida por IA, desde el brief hasta el master aprobado.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className="dark">
      <body className="min-h-screen bg-background text-foreground antialiased">
        {children}
      </body>
    </html>
  );
}
