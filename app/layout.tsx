import "antd/dist/reset.css";
import "./globals.css";
import AntdCompatibility from "@/components/antd-compatibility";
export const metadata={title:"Prestige Trading Arena",description:"Prestige Trading Arena — trading competitions, MT5 performance monitoring and participant analytics."};
export default function RootLayout({children}:{children:React.ReactNode}){
 return <html lang="en"><body><AntdCompatibility/>{children}</body></html>;
}
