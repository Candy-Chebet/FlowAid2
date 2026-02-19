import { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Heart, Search, User, UserX, Loader2, Filter, Wallet, School, Copy, CheckCircle2, ArrowRight, Bitcoin } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ProjectCard from "@/components/ProjectCard";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";

interface Product {
  id: string;
  name: string;
  description: string | null;
  price: number;
  stock: number | null;
  image_url: string | null;
  is_featured: boolean | null;
  school_id: string | null;
  schools?: {
    id?: string;
    name: string;
    location: string | null;
    students_count: number | null;
  } | null;
}

interface SchoolOption {
  id: string;
  name: string;
  location: string | null;
}

type DonationStep = "details" | "success";

const Donate = () => {
  const [searchParams] = useSearchParams();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [showDonationModal, setShowDonationModal] = useState(false);
  const [quantity, setQuantity] = useState(1);
  const [customAmount, setCustomAmount] = useState("");
  const [donationType, setDonationType] = useState<"registered" | "anonymous">("anonymous");
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [searchQuery, setSearchQuery] = useState(searchParams.get("q") || "");
  const [selectedSchoolId, setSelectedSchoolId] = useState<string | null>(searchParams.get("school"));
  const [selectedSchoolName, setSelectedSchoolName] = useState<string | null>(null);
  const [allSchools, setAllSchools] = useState<SchoolOption[]>([]);
  const [modalSchoolId, setModalSchoolId] = useState<string | null>(null);
  const [donationStep, setDonationStep] = useState<DonationStep>("details");
  const [donationResult, setDonationResult] = useState<{
    donationId: string;
    schoolWalletAddress: string | null;
    transferStatus: string;
    message: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Anonymous donor fields
  const [anonEmail, setAnonEmail] = useState("");
  const [anonName, setAnonName] = useState("");

  const { toast } = useToast();

  useEffect(() => {
    const schoolId = searchParams.get("school");
    setSelectedSchoolId(schoolId);
    fetchProducts(schoolId);
    fetchAllSchools();
    checkAuth();

    const productId = searchParams.get("product");
    if (productId) fetchProductById(productId);
  }, [searchParams]);

  const fetchAllSchools = async () => {
    const { data } = await supabase
      .from("schools")
      .select("id, name, location")
      .eq("status", "approved")
      .order("name");
    setAllSchools(data || []);
  };

  const fetchProductById = async (id: string) => {
    const { data } = await supabase
      .from("products")
      .select("*, schools(name, location, students_count)")
      .eq("id", id)
      .single();
    if (data) {
      setSelectedProduct(data);
      setShowDonationModal(true);
    }
  };

  const checkAuth = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      setIsAuthenticated(true);
      setDonationType("registered");
    }
  };

  const fetchProducts = async (schoolId?: string | null) => {
    let query = supabase
      .from("products")
      .select("*, schools(id, name, location, students_count)")
      .eq("category", "sanitary_pads")
      .order("is_featured", { ascending: false });

    if (schoolId) {
      query = query.eq("school_id", schoolId);
      const { data: school } = await supabase
        .from("schools")
        .select("name")
        .eq("id", schoolId)
        .single();
      if (school) setSelectedSchoolName(school.name);
    }

    const { data, error } = await query;
    if (error) {
      toast({ title: "Error", description: "Failed to load products", variant: "destructive" });
    } else {
      setProducts(data || []);
    }
    setLoading(false);
  };

  const handleDonateClick = (product: Product) => {
    setSelectedProduct(product);
    setQuantity(1);
    setCustomAmount("");
    setModalSchoolId(product.school_id || product.schools?.id || null);
    setDonationStep("details");
    setDonationResult(null);
    setShowDonationModal(true);
  };

  const totalAmount = customAmount
    ? parseFloat(customAmount) || 0
    : (selectedProduct?.price || 0) * quantity;

  const copyWallet = async (address: string) => {
    await navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const processDonation = async () => {
    if (!selectedProduct) return;

    if (donationType === "anonymous" && !anonEmail) {
      toast({ title: "Email Required", description: "Please provide an email for donation confirmation", variant: "destructive" });
      return;
    }
    if (donationType === "registered" && !isAuthenticated) {
      toast({ title: "Login Required", description: "Please log in to donate with your account", variant: "destructive" });
      return;
    }

    setProcessing(true);
    try {
      const amount = totalAmount;
      if (amount <= 0 || isNaN(amount)) {
        toast({ title: "Invalid Amount", description: "Please enter a valid donation amount", variant: "destructive" });
        setProcessing(false);
        return;
      }

      const { data, error } = await supabase.functions.invoke("process-donation", {
        body: {
          productId: selectedProduct.id,
          amount,
          quantity,
          schoolId: modalSchoolId || selectedProduct.school_id,
          isAnonymous: donationType === "anonymous",
          anonymousEmail: donationType === "anonymous" ? anonEmail : undefined,
          anonymousName: donationType === "anonymous" ? anonName : undefined,
        },
      });

      if (error) throw error;

      setDonationResult({
        donationId: data.donationId,
        schoolWalletAddress: data.schoolWalletAddress,
        transferStatus: data.transferStatus,
        message: data.message,
      });
      setDonationStep("success");

      toast({
        title: data.transferStatus === "completed" ? "Donation Sent! 🎉" : "Donation Recorded!",
        description: data.message,
      });
    } catch (error: any) {
      toast({ title: "Error", description: error.message || "Failed to process donation", variant: "destructive" });
    } finally {
      setProcessing(false);
    }
  };

  const filteredProducts = products.filter((p) =>
    searchQuery
      ? p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        p.description?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        p.schools?.name.toLowerCase().includes(searchQuery.toLowerCase())
      : true
  );

  const closeModal = () => {
    setShowDonationModal(false);
    setDonationStep("details");
    setDonationResult(null);
    setAnonEmail("");
    setAnonName("");
  };

  return (
    <div className="min-h-screen">
      <Navbar />

      {/* Hero */}
      <section className="pt-24 pb-12 gradient-hero">
        <div className="container mx-auto px-4 text-center">
          <h1 className="text-4xl md:text-5xl font-extrabold text-white mb-4">
            {selectedSchoolName ? `${selectedSchoolName}'s Store` : "Donate Sanitary Pads"}
          </h1>
          <p className="text-xl text-white/90 max-w-2xl mx-auto">
            {selectedSchoolName
              ? `Support ${selectedSchoolName} by donating essential hygiene products.`
              : "Help provide essential hygiene products to girls in schools. Every donation keeps a girl in school."}
          </p>
          {selectedSchoolId && (
            <Button variant="outline" className="mt-4 border-white text-white hover:bg-white/10"
              onClick={() => window.location.href = "/donate"}>
              View All Schools
            </Button>
          )}
        </div>
      </section>

      {/* Search & Filter */}
      <section className="py-8 bg-muted/30 border-b border-border">
        <div className="container mx-auto px-4">
          <div className="flex flex-col md:flex-row gap-4 items-center justify-between">
            <div className="flex-1 w-full md:max-w-md">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
                <Input
                  placeholder="Search schools or projects..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-10"
                />
              </div>
            </div>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Filter className="w-4 h-4" />
              <span>{filteredProducts.length} projects found</span>
            </div>
          </div>
        </div>
      </section>

      {/* Projects Grid */}
      <section className="py-12">
        <div className="container mx-auto px-4">
          {loading ? (
            <div className="flex justify-center py-20">
              <Loader2 className="w-12 h-12 animate-spin text-primary" />
            </div>
          ) : filteredProducts.length > 0 ? (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">
              {filteredProducts.map((product) => (
                <div key={product.id} onClick={() => handleDonateClick(product)} className="cursor-pointer">
                  <ProjectCard
                    id={product.id}
                    title={product.name}
                    description={product.description || "Help provide sanitary supplies to girls in need."}
                    schoolName={product.schools?.name || "Kenyan School"}
                    location={product.schools?.location || "Kenya"}
                    imageUrl={product.image_url}
                    amountNeeded={product.price * (product.stock || 100)}
                    amountRaised={product.price * Math.floor((product.stock || 100) * 0.3)}
                    isUrgent={product.is_featured || false}
                    studentsHelped={product.schools?.students_count || 0}
                    category="sanitary_pads"
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-20">
              <Heart className="w-16 h-16 mx-auto text-muted-foreground mb-4" />
              <h3 className="text-2xl font-bold mb-2">No projects found</h3>
              <p className="text-muted-foreground mb-6">
                {searchQuery ? "Try adjusting your search." : "Check back soon for new projects!"}
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Donation Modal */}
      <Dialog open={showDonationModal} onOpenChange={closeModal}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-2xl">
              {donationStep === "success" ? "Donation Complete! 🎉" : "Complete Your Donation"}
            </DialogTitle>
            <DialogDescription>
              {selectedProduct && donationStep !== "success" && `Supporting: ${selectedProduct.name}`}
            </DialogDescription>
          </DialogHeader>

          {/* SUCCESS STEP */}
          {donationStep === "success" && donationResult && (
            <div className="space-y-6 py-4">
              <div className="text-center">
                <CheckCircle2 className="w-16 h-16 mx-auto text-green-500 mb-4" />
                <p className="text-lg font-semibold">{donationResult.message}</p>
              </div>

              {donationResult.transferStatus === "manual_required" && donationResult.schoolWalletAddress && (
                <div className="p-4 rounded-lg border-2 border-primary/30 bg-primary/5 space-y-3">
                  <div className="flex items-center gap-2">
                    <Bitcoin className="w-5 h-5 text-primary" />
                    <h4 className="font-semibold">Send to School's Bitnob Wallet</h4>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Open your Bitnob app and send to this wallet address:
                  </p>
                  <div className="flex items-center gap-2 p-3 rounded-md bg-background border">
                    <code className="flex-1 text-sm font-mono break-all">
                      {donationResult.schoolWalletAddress}
                    </code>
                    <Button size="icon" variant="ghost" onClick={() => copyWallet(donationResult.schoolWalletAddress!)}>
                      {copied ? <CheckCircle2 className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Reference your donation ID: <strong>{donationResult.donationId}</strong>
                  </p>
                </div>
              )}

              {donationResult.transferStatus === "completed" && (
                <div className="p-4 rounded-lg bg-green-50 border border-green-200 text-center">
                  <p className="text-green-700 font-medium">
                    Transfer automatically completed via Bitnob wallet!
                  </p>
                </div>
              )}

              <Button className="w-full btn-primary" onClick={closeModal}>Done</Button>
            </div>
          )}

          {/* DONATION DETAILS STEP */}
          {donationStep === "details" && selectedProduct && (
            <div className="space-y-6 py-4">
              {/* How it works banner */}
              <div className="p-3 rounded-lg bg-blue-50 border border-blue-200">
                <div className="flex items-start gap-2">
                  <Bitcoin className="w-5 h-5 text-blue-600 mt-0.5 shrink-0" />
                  <div className="text-sm text-blue-800">
                    <p className="font-semibold mb-1">Powered by Bitnob Wallets</p>
                    <p>Donations go directly from your Bitnob wallet to the school's wallet. No middlemen.</p>
                  </div>
                </div>
              </div>

              {/* Product Info */}
              <div className="p-4 rounded-lg bg-primary/5 border border-primary/20">
                <h3 className="font-semibold text-lg">{selectedProduct.name}</h3>
                <p className="text-primary font-bold mt-1">${selectedProduct.price.toFixed(2)} per pack</p>
              </div>

              {/* School Selection */}
              <div className="space-y-2">
                <Label className="flex items-center gap-2">
                  <School className="w-4 h-4" />
                  Select School to Receive Donation *
                </Label>
                <Select value={modalSchoolId || ""} onValueChange={(value) => setModalSchoolId(value)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a school..." />
                  </SelectTrigger>
                  <SelectContent>
                    {allSchools.map((school) => (
                      <SelectItem key={school.id} value={school.id}>
                        {school.name}{school.location ? ` — ${school.location}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Donation Type */}
              <Tabs value={donationType} onValueChange={(v) => setDonationType(v as "registered" | "anonymous")}>
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="anonymous" className="flex items-center gap-2">
                    <UserX className="w-4 h-4" /> Anonymous
                  </TabsTrigger>
                  <TabsTrigger value="registered" className="flex items-center gap-2">
                    <User className="w-4 h-4" /> With Account
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="anonymous" className="space-y-4 mt-4">
                  <div className="p-4 rounded-lg bg-muted/50 border">
                    <p className="text-sm text-muted-foreground mb-4">
                      Donate without creating an account. You'll send funds via Bitnob to the school's wallet.
                    </p>
                    <div className="space-y-3">
                      <div className="space-y-2">
                        <Label htmlFor="anon-name">Name (Optional)</Label>
                        <Input id="anon-name" placeholder="Your name" value={anonName} onChange={(e) => setAnonName(e.target.value)} />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="anon-email">Email *</Label>
                        <Input id="anon-email" type="email" placeholder="your@email.com" value={anonEmail} onChange={(e) => setAnonEmail(e.target.value)} required />
                      </div>
                    </div>
                  </div>
                </TabsContent>

                <TabsContent value="registered" className="mt-4">
                  {isAuthenticated ? (
                    <div className="p-4 rounded-lg bg-success/10 border border-success/20">
                      <div className="flex items-center gap-2">
                        <User className="w-5 h-5 text-success" />
                        <span className="font-medium text-success">Logged in</span>
                      </div>
                      <p className="text-sm text-muted-foreground mt-1">
                        Your donation will be linked to your account. A Bitnob wallet will be set up for you automatically.
                      </p>
                    </div>
                  ) : (
                    <div className="p-4 rounded-lg bg-muted/50 border text-center">
                      <p className="text-sm text-muted-foreground mb-3">Log in to track your donations and impact</p>
                      <Button variant="outline" onClick={() => window.location.href = "/auth?type=donor"}>
                        Log In / Sign Up
                      </Button>
                    </div>
                  )}
                </TabsContent>
              </Tabs>

              {/* Quantity */}
              <div className="space-y-2">
                <Label htmlFor="quantity">Quantity (Packs)</Label>
                <Input
                  id="quantity"
                  type="number"
                  min="1"
                  max={selectedProduct.stock || 100}
                  value={quantity}
                  onChange={(e) => {
                    setQuantity(Math.max(1, parseInt(e.target.value) || 1));
                    setCustomAmount("");
                  }}
                />
                <p className="text-sm text-muted-foreground">
                  ${selectedProduct.price} per pack = ${(selectedProduct.price * quantity).toFixed(2)} total
                </p>
              </div>

              {/* Divider */}
              <div className="relative">
                <div className="absolute inset-0 flex items-center"><span className="w-full border-t" /></div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-background px-2 text-muted-foreground">Or custom amount</span>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="custom-amount">Custom Amount (USD)</Label>
                <Input
                  id="custom-amount"
                  type="number"
                  min="1"
                  step="0.01"
                  placeholder="Enter amount"
                  value={customAmount}
                  onChange={(e) => setCustomAmount(e.target.value)}
                />
              </div>

              {/* Total */}
              <div className="p-4 rounded-lg gradient-coral text-white">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Total Donation:</span>
                  <span className="text-3xl font-extrabold">${totalAmount.toFixed(2)}</span>
                </div>
                <p className="text-white/80 text-sm mt-1">Sent via Bitnob wallet → School wallet</p>
              </div>

              {/* Actions */}
              <div className="flex gap-3">
                <Button variant="outline" className="flex-1" onClick={closeModal} disabled={processing}>
                  Cancel
                </Button>
                <Button
                  onClick={processDonation}
                  disabled={
                    processing ||
                    (donationType === "anonymous" && !anonEmail) ||
                    (donationType === "registered" && !isAuthenticated) ||
                    !modalSchoolId
                  }
                  className="flex-1 btn-primary"
                >
                  {processing ? (
                    <><Loader2 className="mr-2 w-4 h-4 animate-spin" /> Processing...</>
                  ) : (
                    <><Wallet className="mr-2 w-4 h-4" /> Send Donation <ArrowRight className="ml-1 w-4 h-4" /></>
                  )}
                </Button>
              </div>
              <p className="text-xs text-center text-muted-foreground">
                Powered by Bitnob wallet-to-wallet transfers
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Footer />
    </div>
  );
};

export default Donate;
