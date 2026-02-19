import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Store, DollarSign, Users, TrendingUp, Package, Heart, Loader2, Wallet, Copy, CheckCircle2, ArrowDownToLine, Bitcoin } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { useToast } from "@/hooks/use-toast";

interface Donation {
  id: string;
  amount: number;
  created_at: string;
  purpose: string | null;
  profiles?: { full_name: string | null } | null;
  products?: { name: string } | null;
}

interface SchoolData {
  id: string;
  name: string;
  students_count: number | null;
  total_received: number | null;
  status: string;
  wallet_address: string | null;
  bitnob_wallet_address?: string | null;
}

function formatTimeAgo(dateString: string) {
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays} days ago`;
  return date.toLocaleDateString();
}

const SUPPORTED_CURRENCIES = [
  { code: "KES", name: "Kenyan Shilling" },
  { code: "NGN", name: "Nigerian Naira" },
  { code: "GHS", name: "Ghanaian Cedi" },
  { code: "UGX", name: "Ugandan Shilling" },
  { code: "TZS", name: "Tanzanian Shilling" },
];

const SchoolDashboard = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [school, setSchool] = useState<SchoolData | null>(null);
  const [donations, setDonations] = useState<Donation[]>([]);
  const [productsCount, setProductsCount] = useState(0);
  const [donorsCount, setDonorsCount] = useState(0);
  const [copied, setCopied] = useState(false);
  const [showOfframpModal, setShowOfframpModal] = useState(false);
  const [offrampProcessing, setOfframpProcessing] = useState(false);
  const [hasWalletColumn, setHasWalletColumn] = useState(false);

  // Offramp form
  const [offrampAmount, setOfframpAmount] = useState("");
  const [offrampCurrency, setOfframpCurrency] = useState("KES");
  const [accountNumber, setAccountNumber] = useState("");
  const [bankCode, setBankCode] = useState("");
  const [accountName, setAccountName] = useState("");

  useEffect(() => {
    const checkAuthAndLoadData = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { navigate("/auth?type=school"); return; }

      // Fetch base school data (columns that always exist)
      const { data: schoolData } = await supabase
        .from("schools")
        .select("id, name, students_count, total_received, status, wallet_address")
        .eq("profile_id", session.user.id)
        .single();

      if (!schoolData) { navigate("/auth?type=school"); return; }

      let mergedSchool: SchoolData = { ...schoolData, bitnob_wallet_address: null };

      // Try the new bitnob columns (only exist after migration)
      try {
        const { data: extSchool } = await supabase
          .from("schools")
          .select("bitnob_wallet_address, bitnob_wallet_id")
          .eq("id", schoolData.id)
          .single();
        if (extSchool?.bitnob_wallet_address) {
          mergedSchool.bitnob_wallet_address = extSchool.bitnob_wallet_address;
          setHasWalletColumn(true);
        }
      } catch {
        // Migration not yet applied — silent fallback
      }

      setSchool(mergedSchool);

      const { data: donationsData } = await supabase
        .from("donations")
        .select(`id, amount, created_at, purpose, profiles(full_name), products(name)`)
        .eq("school_id", schoolData.id)
        .order("created_at", { ascending: false })
        .limit(5);

      if (donationsData) {
        setDonations(donationsData as Donation[]);
        const uniqueDonors = new Set(donationsData.map(d => d.profiles?.full_name).filter(Boolean));
        setDonorsCount(uniqueDonors.size);
      }

      const { count } = await supabase
        .from("products")
        .select("id", { count: "exact", head: true })
        .eq("school_id", schoolData.id);
      setProductsCount(count || 0);

      setLoading(false);
    };

    checkAuthAndLoadData();
  }, [navigate]);

  const activeWalletAddress = school?.bitnob_wallet_address || school?.wallet_address;

  const copyWallet = async () => {
    if (!activeWalletAddress) return;
    await navigator.clipboard.writeText(activeWalletAddress);
    setCopied(true);
    toast({ title: "Copied!", description: "Wallet address copied to clipboard" });
    setTimeout(() => setCopied(false), 2000);
  };

  const submitOfframp = async () => {
    if (!offrampAmount || !accountNumber || !bankCode || !accountName) {
      toast({ title: "Missing Fields", description: "Please fill in all required fields", variant: "destructive" });
      return;
    }
    const amount = parseFloat(offrampAmount);
    if (isNaN(amount) || amount <= 0) {
      toast({ title: "Invalid Amount", description: "Enter a valid amount", variant: "destructive" });
      return;
    }

    setOfframpProcessing(true);
    try {
      const { data, error } = await supabase.functions.invoke("request-offramp", {
        body: { amount, currency: offrampCurrency, accountNumber, bankCode, accountName },
      });
      if (error) throw error;
      toast({
        title: "Offramp Initiated! 🏦",
        description: data.message || `Withdrawal of ${offrampCurrency} requested successfully.`,
      });
      setShowOfframpModal(false);
      setOfframpAmount(""); setAccountNumber(""); setBankCode(""); setAccountName("");
    } catch (err: any) {
      toast({ title: "Offramp Failed", description: err.message || "Please try again or contact support", variant: "destructive" });
    } finally {
      setOfframpProcessing(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  const hasDonations = donations.length > 0;
  const totalReceived = school?.total_received || 0;
  const impactItems = hasDonations ? [
    { category: "Sanitary Supplies", amount: totalReceived * 0.6, percentage: 60 },
    { category: "School Materials", amount: totalReceived * 0.3, percentage: 30 },
    { category: "Other Needs", amount: totalReceived * 0.1, percentage: 10 },
  ] : [];

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="flex-1 pt-20 p-4 md:pt-24 md:p-8">
        <div className="container mx-auto">
          {/* Header */}
          <div className="mb-8">
            <h1 className="text-4xl font-bold mb-2">{school?.name || "School Dashboard"}</h1>
            <p className="text-muted-foreground text-lg">
              {school?.status === "approved" ? "Your school is approved and receiving donations" : `Status: ${school?.status}`}
            </p>
          </div>

          {/* Wallet Card */}
          <Card className="mb-8 border-2 border-primary/20 bg-gradient-to-br from-primary/5 to-accent/5">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Bitcoin className="w-6 h-6 text-primary" />
                School Bitnob Wallet
              </CardTitle>
              <CardDescription>
                Donors send funds directly to this wallet. Convert to local currency when needed.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {activeWalletAddress ? (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label className="text-sm text-muted-foreground">Your Wallet Address</Label>
                    <div className="flex items-center gap-2 p-3 rounded-lg bg-background border">
                      <Wallet className="w-4 h-4 text-muted-foreground shrink-0" />
                      <code className="flex-1 text-sm font-mono break-all">{activeWalletAddress}</code>
                      <Button size="icon" variant="ghost" onClick={copyWallet}>
                        {copied ? <CheckCircle2 className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Share this address with donors so they can send directly from their Bitnob wallets.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="p-4 rounded-lg bg-green-50 border border-green-200">
                      <p className="text-sm text-green-700 mb-1">Total Received (USD)</p>
                      <p className="text-2xl font-bold text-green-800">${totalReceived.toLocaleString()}</p>
                    </div>
                    <div className="p-4 rounded-lg bg-blue-50 border border-blue-200">
                      <p className="text-sm text-blue-700 mb-1">Total Donors</p>
                      <p className="text-2xl font-bold text-blue-800">{donorsCount}</p>
                    </div>
                  </div>
                  <Button className="w-full btn-primary" onClick={() => setShowOfframpModal(true)}>
                    <ArrowDownToLine className="mr-2 w-4 h-4" />
                    Withdraw to Local Currency
                  </Button>
                  <p className="text-xs text-center text-muted-foreground">
                    Convert your wallet balance to KES, NGN, GHS or other local currencies for supplier payments
                  </p>
                </div>
              ) : (
                <div className="p-4 rounded-lg bg-muted/50 text-center space-y-2">
                  <Wallet className="w-10 h-10 mx-auto text-muted-foreground" />
                  <p className="text-sm text-muted-foreground">
                    Your Bitnob wallet will be automatically created when the first donation comes in.
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Share your school profile so donors can find and support you.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Stats Grid */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
            <Card className="card-soft border-primary/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm text-primary">
                  <DollarSign className="w-4 h-4" /> Total Received
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold">${totalReceived.toLocaleString()}</p>
              </CardContent>
            </Card>
            <Card className="card-soft border-accent/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm text-accent">
                  <Heart className="w-4 h-4" /> Donors
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold">{donorsCount}</p>
              </CardContent>
            </Card>
            <Card className="card-soft border-primary/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm text-primary">
                  <Store className="w-4 h-4" /> Products
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold">{productsCount}</p>
              </CardContent>
            </Card>
            <Card className="card-soft border-accent/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm text-accent">
                  <Users className="w-4 h-4" /> Students
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold">{school?.students_count || 0}</p>
              </CardContent>
            </Card>
          </div>

          {/* Main Content */}
          <div className="grid md:grid-cols-2 gap-8 mb-8">
            <Card className="card-soft">
              <CardHeader>
                <CardTitle>Recent Donations</CardTitle>
                <CardDescription>
                  {hasDonations ? "Latest wallet transfers from donors" : "Donations will appear here"}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {hasDonations ? (
                  donations.map((donation) => (
                    <div key={donation.id} className="flex items-center gap-3 p-3 rounded-lg bg-muted/50">
                      <div className="w-10 h-10 rounded-full gradient-pink flex items-center justify-center flex-shrink-0">
                        <Heart className="w-5 h-5 text-white" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium">{donation.profiles?.full_name || "Anonymous"}</p>
                        <p className="text-sm text-muted-foreground">
                          {donation.products?.name || donation.purpose || "Bitnob wallet transfer"}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-bold text-primary">${Number(donation.amount).toLocaleString()}</p>
                        <p className="text-xs text-muted-foreground">{formatTimeAgo(donation.created_at)}</p>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="text-center py-8 text-muted-foreground">
                    <Heart className="w-12 h-12 mx-auto mb-4 opacity-50" />
                    <p>No donations yet</p>
                    <p className="text-sm">Share your school page to start receiving donations</p>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="card-soft gradient-mixed text-white">
              <CardHeader>
                <CardTitle className="text-white flex items-center gap-2">
                  <Store className="w-6 h-6" /> School Store
                </CardTitle>
                <CardDescription className="text-white/80">Manage your products and needs</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="p-4 rounded-lg bg-white/10 backdrop-blur">
                    <p className="text-sm text-white/80 mb-1">Active Products</p>
                    <p className="text-2xl font-bold text-white">{productsCount}</p>
                  </div>
                  <div className="p-4 rounded-lg bg-white/10 backdrop-blur">
                    <p className="text-sm text-white/80 mb-1">Total Donations</p>
                    <p className="text-2xl font-bold text-white">{donations.length}</p>
                  </div>
                </div>
                <Link to="/other-donations">
                  <Button variant="secondary" className="w-full" size="lg">
                    <Package className="mr-2 w-5 h-5" /> View Products
                  </Button>
                </Link>
                <Button
                  variant="secondary"
                  className="w-full"
                  size="lg"
                  onClick={() => setShowOfframpModal(true)}
                  disabled={!activeWalletAddress}
                >
                  <ArrowDownToLine className="mr-2 w-5 h-5" /> Withdraw to Bank
                </Button>
              </CardContent>
            </Card>
          </div>

          {/* Impact Report */}
          <Card className="card-soft">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <TrendingUp className="w-6 h-6 text-primary" /> Impact Overview
              </CardTitle>
              <CardDescription>How donations are being used</CardDescription>
            </CardHeader>
            <CardContent>
              {impactItems.length > 0 ? (
                <div className="grid md:grid-cols-3 gap-4">
                  {impactItems.map((item, i) => (
                    <div key={i} className="p-4 rounded-xl bg-muted/50">
                      <div className="flex justify-between items-start mb-2">
                        <h4 className="font-medium">{item.category}</h4>
                        <span className="text-sm font-bold text-primary">{item.percentage}%</span>
                      </div>
                      <p className="text-2xl font-bold mb-2">${item.amount.toLocaleString()}</p>
                      <div className="w-full h-2 bg-background rounded-full overflow-hidden">
                        <div className="h-full gradient-pink rounded-full" style={{ width: `${item.percentage}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-8 text-muted-foreground">
                  <TrendingUp className="w-12 h-12 mx-auto mb-4 opacity-50" />
                  <p>No impact data yet</p>
                  <p className="text-sm">Once you receive donations, impact breakdown will appear here</p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </main>

      {/* Offramp Modal */}
      <Dialog open={showOfframpModal} onOpenChange={setShowOfframpModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowDownToLine className="w-5 h-5" /> Withdraw to Local Currency
            </DialogTitle>
            <DialogDescription>
              Convert your Bitnob wallet balance to local currency. Funds arrive in 1-2 business days.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              <p className="text-sm text-amber-800">
                ⚠️ Some suppliers require real currency. Use this to offramp your wallet balance for cash payments.
              </p>
            </div>
            <div className="space-y-2">
              <Label>Amount (USD) *</Label>
              <Input type="number" min="1" step="0.01" placeholder="Enter amount to withdraw"
                value={offrampAmount} onChange={(e) => setOfframpAmount(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Withdraw Currency *</Label>
              <Select value={offrampCurrency} onValueChange={setOfframpCurrency}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <SelectItem key={c.code} value={c.code}>{c.code} — {c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Account Name *</Label>
              <Input placeholder="Name on bank account" value={accountName} onChange={(e) => setAccountName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Account / Phone Number *</Label>
              <Input placeholder="Bank account or mobile money number" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Bank / Provider Code *</Label>
              <Input placeholder="e.g. KCB, GTB, Mpesa" value={bankCode} onChange={(e) => setBankCode(e.target.value)} />
            </div>
            <div className="flex gap-3">
              <Button variant="outline" className="flex-1" onClick={() => setShowOfframpModal(false)} disabled={offrampProcessing}>
                Cancel
              </Button>
              <Button className="flex-1 btn-primary" onClick={submitOfframp} disabled={offrampProcessing}>
                {offrampProcessing ? (
                  <><Loader2 className="mr-2 w-4 h-4 animate-spin" /> Processing...</>
                ) : (
                  <><ArrowDownToLine className="mr-2 w-4 h-4" /> Withdraw</>
                )}
              </Button>
            </div>
            <p className="text-xs text-center text-muted-foreground">
              Powered by Bitnob offramp — secure, fast local payouts
            </p>
          </div>
        </DialogContent>
      </Dialog>

      <Footer />
    </div>
  );
};

export default SchoolDashboard;
