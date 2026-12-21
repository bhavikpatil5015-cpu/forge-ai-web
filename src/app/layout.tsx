import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {title:"Forge AI — Intelligence built for action",description:"A focused AI workspace for conversations, agents, and teams."};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>}
