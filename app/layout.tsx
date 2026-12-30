import { ClerkProvider } from "@clerk/nextjs";
import "./globals.css";

export const metadata = {
  title: "LendLoop · Neighborhood tool library",
  description: "Find and share tools with your neighbors.",
};

const clerkAppearance = {
  variables: {
    colorPrimary: "#174d3c",
    colorText: "#173e34",
    colorTextSecondary: "#50655e",
    colorBackground: "#ffffff",
    colorInputBackground: "#ffffff",
    colorInputText: "#173e34",
    colorDanger: "#a13d16",
    borderRadius: "10px",
    fontFamily: "system-ui, sans-serif",
  },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <ClerkProvider appearance={clerkAppearance}>
      <html lang="en">
        <body>{children}</body>
      </html>
    </ClerkProvider>
  );
}
