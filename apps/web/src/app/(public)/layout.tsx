import "./marketing.css";

export default function PublicLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <div className="mk">{children}</div>;
}
