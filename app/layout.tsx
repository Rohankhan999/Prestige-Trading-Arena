import "antd/dist/reset.css";
import "./globals.css";
export const metadata={title:"Prestige Trading Arena",description:"Prestige Trading Arena — trading competitions, MT5 performance monitoring and participant analytics."};
export default function RootLayout({children}:{children:React.ReactNode}){
 return <html lang="en"><body>{children}</body></html>;
}
