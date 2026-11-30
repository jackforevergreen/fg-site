import FGLogo from "@/assets/logo.png";
import LoginModal from "@/components/auth/LoginModal";
import { Button } from "@/components/ui/button";
import { auth } from "@/lib/firebase";
import { User as FirebaseUser } from "firebase/auth";
import { motion } from "framer-motion";
import { ChevronDown, Menu, User, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

type NavItem = {
  name: string;
  href: string;
  children?: { name: string; href: string }[];
};

const navigationItems: NavItem[] = [
  { name: "Home", href: "/" },
  { name: "Carbon Calculator", href: "/carbon-calculator" },
  { name: "Blog", href: "/post" },
  { name: "About", href: "/about" },
  {
    name: "Carbon Credits",
    href: "/carboncredits",
    children: [
      { name: "All Projects", href: "/projects" },
      { name: "The Russas Project", href: "/projects#russas" },
      { name: "Pamona Hydroelectric", href: "/projects#pamona" },
      { name: "Quebec Sustainable Community", href: "/projects#canada" },
      { name: "Colombia Biological Corridors", href: "/projects#colombia" },
    ],
  },
];

const isItemActive = (item: NavItem, pathname: string) =>
  pathname === item.href ||
  (item.href !== "/" && pathname.startsWith(item.href)) ||
  (item.children?.some((c) => pathname === c.href.split("#")[0]) ?? false);

const Navigation = () => {
  const [open, setOpen] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged((currentUser) => {
      setUser(currentUser);
    });
    return () => unsubscribe();
  }, []);

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 bg-background/95 backdrop-blur-sm border-b border-border">
      <div className="container mx-auto px-4">
        {/* Top bar */}
        <div className="flex items-center justify-between h-16">
          {/* Brand */}
          <a
            href="/"
            aria-label="Forevergreen home"
            className="flex items-center gap-3"
            onClick={() => setOpen(false)}
          >
            <img
              src={FGLogo}
              alt="Forevergreen"
              className="h-8 w-auto md:h-10 object-contain select-none"
              draggable={false}
            />
            <span className="text-lg md:text-2xl font-bold text-foreground">
              Forever
              <span
                className="text-lg md:text-2xl font-bold text-foreground"
                style={{ color: "#217E38" }}
              >
                green
              </span>
            </span>
          </a>

          {/* Desktop links */}
          <div className="hidden lg:flex items-center space-x-8">
            {navigationItems.map((item, i) => {
              const isActive = isItemActive(item, location.pathname);
              if (item.children) {
                return (
                  <div key={i} className="relative group">
                    <a
                      href={item.href}
                      aria-haspopup="true"
                      className={`inline-flex items-center gap-1 text-lg font-bold transition-colors duration-200 hover:text-primary ${
                        isActive
                          ? "text-primary border-b-2 border-primary pb-1"
                          : "text-muted-foreground"
                      }`}
                    >
                      {item.name}
                      <ChevronDown className="h-4 w-4 transition-transform duration-200 group-hover:rotate-180 group-focus-within:rotate-180" />
                    </a>
                    {/* Dropdown (pt-3 bridges the hover gap) */}
                    <div className="absolute right-0 top-full pt-3 invisible opacity-0 translate-y-1 group-hover:visible group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:visible group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all duration-150">
                      <div className="w-72 rounded-xl border border-border bg-background shadow-lg py-2">
                        {item.children.map((child, j) => (
                          <a
                            key={j}
                            href={child.href}
                            className={`block px-4 py-2 text-base hover:bg-primary/10 hover:text-primary ${
                              j === 0
                                ? "font-bold text-foreground border-b border-border mb-1 pb-3"
                                : "font-medium text-muted-foreground"
                            }`}
                          >
                            {child.name}
                          </a>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              }
              return (
                <motion.a
                  key={i}
                  href={item.href}
                  className={`text-lg font-bold transition-all duration-200 hover:text-primary hover:scale-105 ${
                    isActive
                      ? "text-primary border-b-2 border-primary pb-1"
                      : "text-muted-foreground"
                  }`}
                  whileHover={{
                    scale: 1.05,
                    transition: { duration: 0.15, ease: "easeOut" },
                  }}
                  whileTap={{
                    scale: 0.95,
                    transition: { duration: 0.1 },
                  }}
                >
                  <motion.span
                    whileHover={{
                      y: -1,
                      transition: { duration: 0.15 },
                    }}
                  >
                    {item.name}
                  </motion.span>
                </motion.a>
              );
            })}
          </div>

          {/* Desktop Profile/Login Button */}
          {user ? (
            <Button
              size="lg"
              className="hidden lg:flex text-lg text-white gap-2 border-0 shadow-lg hover:shadow-xl transition-all bg-gradient-to-r from-green-600 to-green-500 hover:from-green-700 hover:to-green-600"
              onClick={() => navigate("/profile")}
            >
              <div className="h-8 w-8 rounded-full bg-white flex items-center justify-center shadow-md">
                <User className="h-4 w-4 text-green-600" />
              </div>
              <span className="font-bold">Profile</span>
            </Button>
          ) : (
            <Button
              variant="hero"
              size="lg"
              className="hidden lg:flex text-lg font-semibold shadow-md hover:shadow-lg transition-all"
              onClick={() => setLoginModalOpen(true)}
            >
              Log In
            </Button>
          )}

          {/* Mobile hamburger */}
          <button
            className="lg:hidden inline-flex items-center justify-center p-2 rounded-md text-foreground hover:text-primary focus:outline-none focus:ring-2 focus:ring-primary"
            aria-label="Open menu"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>

        {/* Mobile slide-down panel */}
        <div
          className={`lg:hidden overflow-hidden transition-[max-height,opacity] duration-300 ${
            open ? "max-h-[800px] opacity-100" : "max-h-0 opacity-0"
          }`}
        >
          <div className="py-3 border-t border-border bg-gray-50/50">
            {navigationItems.map((item, i) => {
              const isActive = isItemActive(item, location.pathname);
              return (
                <div key={i}>
                <motion.a
                  key={i}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className={`block mx-2 mb-1 px-4 py-3 text-base font-bold rounded-lg transition-all duration-200 ${
                    isActive
                      ? "text-white bg-primary shadow-md"
                      : "text-foreground bg-white hover:bg-primary/10 hover:text-primary"
                  } border border-gray-200 hover:border-primary hover:shadow-sm`}
                  whileHover={{
                    scale: 1.01,
                    x: 2,
                    transition: { duration: 0.15 },
                  }}
                  whileTap={{
                    scale: 0.98,
                    transition: { duration: 0.1 },
                  }}
                >
                  {item.name}
                </motion.a>
                {item.children && (
                  <div className="ml-6 mr-2 mb-2 border-l-2 border-primary/30 pl-2">
                    {item.children.map((child, j) => (
                      <a
                        key={j}
                        href={child.href}
                        onClick={() => setOpen(false)}
                        className="block px-3 py-2 text-sm font-semibold text-muted-foreground rounded-md hover:bg-primary/10 hover:text-primary"
                      >
                        {child.name}
                      </a>
                    ))}
                  </div>
                )}
                </div>
              );
            })}

            <div className="px-2 pt-3 pb-4">
              {user ? (
                <Button
                  className="w-full gap-2 h-12 font-bold text-white bg-gradient-to-r from-green-600 to-green-500 hover:from-green-700 hover:to-green-600 shadow-md hover:shadow-lg transition-all border-0"
                  onClick={() => {
                    setOpen(false);
                    navigate("/profile");
                  }}
                >
                  <div className="h-8 w-8 rounded-full bg-white flex items-center justify-center shadow-md">
                    <User className="h-4 w-4 text-green-600" />
                  </div>
                  Profile
                </Button>
              ) : (
                <Button
                  variant="hero"
                  className="w-full h-12 font-bold text-base shadow-md hover:shadow-lg transition-all"
                  onClick={() => {
                    setOpen(false);
                    setLoginModalOpen(true);
                  }}
                >
                  Log In
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Login Modal */}
      <LoginModal
        isOpen={loginModalOpen}
        onClose={() => setLoginModalOpen(false)}
        onSuccess={() => window.location.reload()}
      />
    </nav>
  );
};

export default Navigation;
